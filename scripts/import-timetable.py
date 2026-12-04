"""Build the planner's timetable from the pinned Tehran Metro v1.6.0 checkout.

Usage: python scripts/import-timetable.py /path/to/tehran-metro
Requires xlrd (pip install xlrd). The checked-in output runs without Python.
"""
import json
from pathlib import Path
import re
import sys

import xlrd

source = Path(sys.argv[1])
resources = source / "shared/src/commonMain/composeResources/files"
scripts = source / "scripts/src/main"
configuration = (scripts / "java/app/ma/scripts/schedule/ScheduleExtractor.kt").read_text()
constants = {key: int(value) for key, value in re.findall(r"const val (\w+) = (\d+)", configuration)}
network = json.loads((resources / "stations.json").read_text())
stations = {sid: value["translations"]["fa"] for sid, value in network.items() if not value["disabled"]}
schedules = []

for file_name, settings in re.findall(r'fileName = "([^"]+)"(.*?)(?=fileName = |\Z)', configuration, re.S):
    line = int(file_name[-1])
    section = "2" if "branch" in file_name else "1"
    lookup = json.loads((resources / f"train_schedule_{line}.json").read_text())[section]
    workbook = xlrd.open_workbook(scripts / "resources" / f"{file_name}.xls")
    sheets = re.findall(
        r'sheetIndex = (\d+),\s*name = "[^"]+",\s*serialName = "([^"]+)",'
        r'\s*firstRow = (\w+),\s*firstCol = (\w+)', settings
    )
    for index, key, first_row, first_col in sheets:
        sheet = workbook.sheet_by_index(int(index))
        header = constants[first_row]
        rows = range(header + 1, min(sheet.nrows, 201))
        columns = {
            col: {
                row: sheet.cell_value(row, col)
                for row in rows
                if sheet.cell_type(row, col) in (xlrd.XL_CELL_NUMBER, xlrd.XL_CELL_DATE)
            }
            for col in range(constants[first_col], sheet.ncols)
            if sheet.cell_type(header, col) == xlrd.XL_CELL_TEXT
        }
        station_columns = {}
        # The published JSON identifies station names, and the spreadsheet preserves
        # empty cells and train identity across stations on each row.
        for sid, times in lookup.items():
            if sid not in stations or not times.get(key):
                continue
            matches = [col for col, values in columns.items() if list(values.values()) == times[key]]
            if len(matches) != 1:
                raise ValueError(f"{file_name} {key}: could not match {sid} to a unique column")
            station_columns[sid] = matches[0]
        if len(set(station_columns.values())) != len(station_columns):
            raise ValueError(f"{file_name} {key}: multiple stations matched the same column")

        # Most sheets use direction order for station columns. Some keep the
        # opposite order, so infer orientation from the actual train rows.
        ordered_ids = sorted(station_columns, key=station_columns.get)
        trips = []
        for row in rows:
            trip = [(sid, columns[station_columns[sid]][row]) for sid in ordered_ids if row in columns[station_columns[sid]]]
            if len(trip) < 2:
                continue
            if trip[0][1] > trip[-1][1] and trip[0][1] - trip[-1][1] < .5:
                trip.reverse()
            stops = []
            for sid, value in trip:
                seconds = round(value * 86400)
                if stops and seconds < stops[-1][1] - 43200:
                    seconds += 86400
                if stops and seconds < stops[-1][1]:
                    raise ValueError(f"{file_name} {key} row {row+1}: unordered trip {trip}")
                stops.append((sid, seconds))
            trips.append(stops)
        schedules.append({"line": line, "day": int(key[-1]), "trips": trips})

def encode(route_tables):
    ids = list(stations)
    id_index = {sid: index for index, sid in enumerate(ids)}
    for table in route_tables:
        table["trips"] = [
            [element for sid, seconds in trip for element in (id_index[sid], seconds)]
            for trip in table["trips"]
        ]
    data = {"stations": list(stations.values()), "tables": route_tables}
    output = Path(__file__).resolve().parents[1] / "dist/timetable.json"
    output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")

encode(schedules)
print(f"Imported {len(stations)} stations and {sum(len(s['trips']) for s in schedules)} scheduled train runs.")
