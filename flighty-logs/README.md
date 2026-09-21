# flighty-logs/

Drop your Flighty CSV export(s) here, e.g. `FlightyExport-2026-09-15.csv`.

The fetcher picks the **lexically last** `*.csv` in this folder (so date-stamped
Flighty filenames naturally select the newest export).

Everything in this folder except this README is gitignored: the export contains
personal data (PNR, seat, cabin class, notes). Never commit it.
