"""CardioSentinel single-lead ECG modelling.

Trains blockage / rhythm detection on the processed_omi dataset, restricted to
the signal chain the deployed device actually produces (single lead, 250 Hz,
0.5-40 Hz band)."""

__version__ = "0.1.0"
