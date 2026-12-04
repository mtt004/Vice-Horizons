"""Extract a compact, deterministic snapshot of Porto Ventura navigation for synchronous startup."""
from collections import defaultdict
import json
from pathlib import Path
import sys


def point(values):
    return [round(value, 4) for value in values]


source = Path(sys.argv[1])
output = Path(__file__).resolve().parents[1] / "src" / "game" / "portoRoadData.json"
network = json.loads((source / "navigation" / "roads.json").read_text(encoding="utf-8"))
spawns = json.loads((source / "navigation" / "spawns.json").read_text(encoding="utf-8"))
minimap = json.loads((source / "navigation" / "minimap.json").read_text(encoding="utf-8"))
surfaces = {
    entry["roadId"]: entry["surface"]
    for entry in json.loads((source / "navigation" / "surface-types.json").read_text(encoding="utf-8"))
}
districts = defaultdict(list)
footprints = []
for node in minimap["nodes"]:
    building = node["extras"]
    district = building["district"]
    districts[district].append(building["center"])
    footprints.append([district, [point(vertex) for vertex in building["footprint"]]])

data = {
    "roads": [
        [road["id"], *road["endpoints"], road["class"], road["structure"], road["name"], road["width"],
         road["layer"], len(road["lanes"]), surfaces[road["id"]], [point(vertex) for vertex in road["points3d"]]]
        for road in network["roads"]
    ],
    "junctions": [
        [node["id"], point(node["position"]), [
            [turn["fromRoad"], turn["fromLane"], turn["toRoad"], turn["toLane"]]
            for turn in node["connections"]
        ]]
        for node in network["junctions"]
    ],
    "coast": [point(vertex) for vertex in network["coast"]],
    "canal": [point(vertex) for vertex in network["canal"]],
    "spawns": [[entry["roadId"], point(entry["position"]), round(entry["headingRadians"], 7)] for entry in spawns],
    "districts": [
        [district, point([sum(p[axis] for p in centers) / len(centers) for axis in (0, 2)])]
        for district, centers in sorted(districts.items())
    ],
    "footprints": footprints,
}
output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
