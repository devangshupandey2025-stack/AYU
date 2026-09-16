import wfdb
import matplotlib.pyplot as plt

record = wfdb.rdrecord(
    r"C:\Users\DEVANGSHU\Desktop\Folders\BlockChain_Project"
    r"\mit-bih-arrhythmia-database-1.0.0"
    r"\mit-bih-arrhythmia-database-1.0.0\100"
)

print("Sampling frequency:", record.fs)
print("Leads:", record.sig_name)

# First 10 seconds
fs = int(record.fs)
seconds = 10

signal = record.p_signal[:fs * seconds, 0]
time = [i / fs for i in range(len(signal))]

plt.figure(figsize=(15, 5))
plt.plot(time, signal)

plt.title("MIT-BIH Record 100 — 10 Second ECG")
plt.xlabel("Time (seconds)")
plt.ylabel("Amplitude (mV)")
plt.grid()

plt.tight_layout()
plt.show()