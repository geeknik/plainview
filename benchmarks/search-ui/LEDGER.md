# Popup search benchmark ledger

- H1: Selecting direct result children will reduce the median search handler time by at least 15% against the current selector based handler in Firefox Nightly at both 100 and 5,000 rows.
- Domain: synthetic, local result rows; eight fixed queries repeated four times in each fresh browser process. Both implementations receive the same DOM, query order, and independent visible row verification.
- Falsifier: any mismatched visible row, an incomplete run, or less than 15% improvement at either row count. A result with unstable process timing has no winner.
- Evidence: a frozen manifest, three fresh Firefox processes per implementation and row count, exact per-query visible indexes, search and verification times, and process timing. These measurements cover popup filtering only; they do not measure scanning, storage, or live page behavior.
- Pilot runs validate the harness and are not selection evidence.
- Environment note: the bundled Linux resource supervisor failed in `preexec_fn` on this macOS host. Each browser trial has a 15 second kill timeout; the reporting process records browser process group CPU and RSS at report time. The run shell applies CPU and output file limits. macOS did not accept an address space limit, so RSS is observed rather than a hard memory cap.
- Correction before frozen run: the 2 MiB shell file limit prevented Firefox startup in a pilot. The run will apply the 180 second CPU limit and per-trial wall timeout, then check persisted evidence size against 2 MiB. The output and memory limits are observational on this host, not hard process limits; the prior environment note's file-limit statement is superseded.
