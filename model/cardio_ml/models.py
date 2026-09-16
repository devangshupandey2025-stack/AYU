import torch
import torch.nn as nn


class BasicBlock1d(nn.Module):
    def __init__(self, in_ch, out_ch, kernel=7, stride=1):
        super().__init__()
        pad = kernel // 2
        self.conv1 = nn.Conv1d(in_ch, out_ch, kernel, stride, pad, bias=False)
        self.bn1 = nn.BatchNorm1d(out_ch)
        self.conv2 = nn.Conv1d(out_ch, out_ch, kernel, 1, pad, bias=False)
        self.bn2 = nn.BatchNorm1d(out_ch)
        self.act = nn.ReLU(inplace=True)
        self.down = None
        if stride != 1 or in_ch != out_ch:
            self.down = nn.Sequential(
                nn.Conv1d(in_ch, out_ch, 1, stride, bias=False),
                nn.BatchNorm1d(out_ch),
            )

    def forward(self, x):
        idt = x if self.down is None else self.down(x)
        out = self.act(self.bn1(self.conv1(x)))
        out = self.bn2(self.conv2(out))
        return self.act(out + idt)


class ResNet1D(nn.Module):
    """1D residual network over a single-lead ECG window.

    Stem uses a wide kernel so the first layer spans a full QRS complex
    (~80 ms = 20 samples at 250 Hz)."""

    def __init__(self, n_out, in_ch=1, widths=(64, 128, 256, 512),
                 blocks=(2, 2, 2, 2), kernel=7, dropout=0.3):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv1d(in_ch, widths[0], 15, 2, 7, bias=False),
            nn.BatchNorm1d(widths[0]),
            nn.ReLU(inplace=True),
            nn.MaxPool1d(3, 2, 1),
        )
        stages = []
        prev = widths[0]
        for si, (w, nb) in enumerate(zip(widths, blocks)):
            for bi in range(nb):
                stride = 2 if (bi == 0 and si > 0) else 1
                stages.append(BasicBlock1d(prev, w, kernel, stride))
                prev = w
        self.stages = nn.Sequential(*stages)
        self.pool = nn.AdaptiveAvgPool1d(1)
        self.drop = nn.Dropout(dropout)
        self.head = nn.Linear(widths[-1], n_out)

    def forward(self, x):
        x = self.stem(x)
        x = self.stages(x)
        x = self.pool(x).squeeze(-1)
        return self.head(self.drop(x))


class InceptionBlock1d(nn.Module):
    def __init__(self, in_ch, out_ch, kernels=(9, 19, 39)):
        super().__init__()
        per = out_ch // (len(kernels) + 1)
        self.branches = nn.ModuleList([
            nn.Conv1d(in_ch, per, k, 1, k // 2, bias=False) for k in kernels
        ])
        self.pool_branch = nn.Sequential(
            nn.MaxPool1d(3, 1, 1),
            nn.Conv1d(in_ch, per, 1, bias=False),
        )
        self.bn = nn.BatchNorm1d(per * (len(kernels) + 1))
        self.act = nn.ReLU(inplace=True)

    def forward(self, x):
        outs = [b(x) for b in self.branches] + [self.pool_branch(x)]
        return self.act(self.bn(torch.cat(outs, dim=1)))


class InceptionTime1D(nn.Module):
    """Multi-scale front end: ECG features live at very different timescales
    (QRS ~80 ms, ST ~200 ms, T ~160 ms, RR ~800 ms)."""

    def __init__(self, n_out, in_ch=1, widths=(32, 64, 128), depth=3, dropout=0.3):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv1d(in_ch, widths[0], 15, 2, 7, bias=False),
            nn.BatchNorm1d(widths[0]),
            nn.ReLU(inplace=True),
        )
        blocks = []
        prev = widths[0]
        for i in range(depth):
            w = widths[min(i, len(widths) - 1)]
            blocks.append(InceptionBlock1d(prev, w))
            if i < depth - 1:
                blocks.append(nn.MaxPool1d(2))
            prev = w
        self.blocks = nn.Sequential(*blocks)
        self.pool = nn.AdaptiveAvgPool1d(1)
        self.drop = nn.Dropout(dropout)
        self.head = nn.Linear(prev, n_out)

    def forward(self, x):
        x = self.stem(x)
        x = self.blocks(x)
        x = self.pool(x).squeeze(-1)
        return self.head(self.drop(x))
