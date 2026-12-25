#!/usr/bin/env python3
"""NYSE full-closure dates. Computed rather than hardcoded, so this never needs
an annual update. Early closes (half days such as Christmas Eve) are NOT
included: the market does open on those, so both editions should still run.

Usage:  python3 nyse_holidays.py 2026-12-25   ->  "Christmas Day"
        python3 nyse_holidays.py 2026-12-24   ->  ""   (a trading day)
"""
from datetime import date, timedelta


def _easter(y):                      # anonymous Gregorian algorithm
    a = y % 19
    b, c = divmod(y, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    mo, da = divmod(h + l - 7 * m + 114, 31)
    return date(y, mo, da + 1)


def _nth_dow(y, month, dow, n):      # n-th <dow> of the month (Mon=0)
    d = date(y, month, 1)
    d += timedelta((dow - d.weekday()) % 7)
    return d + timedelta(7 * (n - 1))


def _last_dow(y, month, dow):
    d = date(y, month + 1, 1) - timedelta(1) if month < 12 else date(y, 12, 31)
    return d - timedelta((d.weekday() - dow) % 7)


def _observed(d):
    """NYSE moves a Saturday holiday to the preceding Friday and a Sunday
    holiday to the following Monday."""
    if d.weekday() == 5:
        return d - timedelta(1)
    if d.weekday() == 6:
        return d + timedelta(1)
    return d


def holidays(y):
    out = {}
    # New Year's Day is the one exception to the observed-date rule: if Jan 1
    # falls on a Saturday the NYSE does NOT close the preceding Friday, so that
    # year simply has no New Year holiday.
    ny = date(y, 1, 1)
    if ny.weekday() != 5:
        out[_observed(ny)] = "New Year's Day"
    out[_nth_dow(y, 1, 0, 3)] = "Martin Luther King Jr. Day"
    out[_nth_dow(y, 2, 0, 3)] = "Presidents' Day"
    out[_easter(y) - timedelta(2)] = "Good Friday"
    out[_last_dow(y, 5, 0)] = "Memorial Day"
    out[_observed(date(y, 6, 19))] = "Juneteenth"
    out[_observed(date(y, 7, 4))] = "Independence Day"
    out[_nth_dow(y, 9, 0, 1)] = "Labor Day"
    out[_nth_dow(y, 11, 3, 4)] = "Thanksgiving"
    out[_observed(date(y, 12, 25))] = "Christmas Day"
    return out


if __name__ == "__main__":
    import sys
    d = date.fromisoformat(sys.argv[1])
    print(holidays(d.year).get(d, ""))
