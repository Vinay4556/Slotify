# Phase 05E — Check against the scans (Semester V)

## What was tested
- Curriculum sheet (credit units, scheme 2024-28): accepted through the curriculum upload.
- Subject allotment sheet (hours per week, 2026-27, page 5 of 8): transcribed to a sheet and tested.

## Fix made from the check
- A curriculum upload must declare the notation of its printed figures (credit units or hours).
  It is refused if it does not match the scheme. Without this, an hours-per-week sheet could be loaded
  as a credit-unit curriculum and read wrongly. Test: NOTATION_MISMATCH.

## Real differences found between the curriculum and the allotment (to be resolved by the college)
Codes in both: 25ECSC304, 26ECSC313, XXECSE3XX.
Only in the allotment: 15ECSW301 (Mini Project), 25ECSC309 (Deep Learning), 25ECSC310 (Computer Vision), 26ECSC312 (Wireless).
Only in the curriculum: 23EHSA303 (appears on another allotment page), 25ECSC312 (Wireless), 25ECSW301 (Mini Project),
26ECP309 (Deep Learning Lab), 26ECSC309 (Deep Learning).

These are four code differences that need the college's confirmation. The system does not decide which
code is right.

## Hours comparison
Not made as an error check. The curriculum prints credit units; the allotment prints hours per week.
For example, 26ECSC313 is 3-0-1 (credit units) in the curriculum and 2-0-1 (hours) in the allotment.
These are not comparable until the college confirms the notation.

## Tests: 204 passing
