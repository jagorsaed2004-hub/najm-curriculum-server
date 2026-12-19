"""Reference implementation of the Najm content validation rules (Constitution v1.0).
Usage: python3 validate_reference.py content/<curriculum_id>
Port these rules into the engine CLI; keep the messages."""
import csv, json, os, sys
from collections import Counter

STAGES = ["prek", "kg1", "kg2"]
GEN_SCHEMAS = {
    "listen_identify": {"select"}, "letter_at_position": {"select", "pair"},
    "same_item_faces": {"pair", "select"}, "numeral_quantity": {"pair", "select"},
    "count_to": {"quantity"}, "category_membership": {"classify", "select"},
    "odd_one_out": {"select"}, "sequence": {"order"}, "pattern": {"complete"},
    "missing_letter": {"complete"}, "trace_glyph": {"trace"}, "free_draw": {"create"},
}
LIM = {
    "options": {"prek": (2, 3), "kg1": (2, 4), "kg2": (2, 6)},
    "pairs": {"prek": (2, 3), "kg1": (2, 4), "kg2": (2, 6)},
    "target_max": {"prek": (1, 5), "kg1": (1, 10), "kg2": (1, 20)},
}
SCREEN = {"prek": 4, "kg1": 6, "kg2": 8}
DIST = {"prek": {"far", "mid"}, "kg1": {"far", "mid", "near"}, "kg2": {"far", "mid", "near"}}
HINT = {"prek": {"after_1_error"}, "kg1": {"after_1_error", "after_2_errors"},
        "kg2": {"after_1_error", "after_2_errors", "on_request"}}
PREFIX = {"AR": "arabic", "EN": "english", "MATH": "math", "COG": "cognitive", "SEL": "sel", "WORLD": "world"}

errs = []
def E(m): errs.append(m)

d = sys.argv[1]
J = lambda n: json.load(open(os.path.join(d, n), encoding="utf-8"))
man = J("manifest.json"); skills = J("skills.json")["skills"]; items = J("items.json")["items"]
exs = J("exercises.json")["exercises"]; pm = J("planet_map.json")["planets"]
aud = list(csv.DictReader(open(os.path.join(d, "audio_manifest.csv"), encoding="utf-8")))
img = list(csv.DictReader(open(os.path.join(d, "image_manifest.csv"), encoding="utf-8")))

for k, c in Counter(a["id"] for a in aud).items():
    if c > 1: E(f"audio id duplicated: {k}")
for k, c in Counter(i["id"] for i in img).items():
    if c > 1: E(f"image id duplicated: {k}")
A = {a["id"]: a for a in aud}; IM = {i["id"] for i in img}
I = {i["id"]: i for i in items}; S = {s["code"]: s for s in skills}
used_aud, used_img = set(), set()

for it in items:
    for k, v in it["audio"].items():
        used_aud.add(v)
        if v not in A: E(f"{it['id']}: audio {v} missing from manifest")
    if it["type"] in ("word", "object", "shape", "color") and "image" not in it:
        E(f"{it['id']}: image required")
    if "image" in it:
        used_img.add(it["image"])
        if it["image"] not in IM: E(f"{it['id']}: image {it['image']} missing")
    for s in it.get("similar", []):
        if s not in I: E(f"{it['id']}: similar {s} missing")
    if it["type"] == "letter" and it["lang"] == "ar" and "sound" in it["audio"] and "tts_risky" not in it.get("flags", []):
        E(f"{it['id']}: letter sound not flagged tts_risky")
    if it["type"] == "word" and it["lang"] == "ar":
        t = it["attrs"]["text"]
        if t.startswith("ال"): E(f"{it['id']}: starts with ال")
        lets = it["attrs"]["letters"]
        for l in lets:
            if l not in I: E(f"{it['id']}: letter {l} missing")
        spelled = "".join(I[l]["attrs"]["glyph"] for l in lets if l in I)
        if spelled != t: E(f"{it['id']}: letters spell {spelled!r} not {t!r}")

def words():
    return [i for i in items if i["type"] == "word" and "ambiguous" not in i.get("flags", [])]

def at_pos(w, pos):
    L = w["attrs"]["letters"]
    if pos == "initial": return {L[0]}
    if pos == "final": return {L[-1]}
    return set(L[1:-1])

by_skill = {}
for ex in exs:
    sk = S.get(ex["skill"])
    if not sk: E(f"{ex['id']}: skill missing"); continue
    st = sk["stage"]
    by_skill.setdefault(ex["skill"], set()).add(ex["schema"])
    g = ex["generator"]; p = g["params"]
    if ex["schema"] not in GEN_SCHEMAS.get(g["name"], set()):
        E(f"{ex['id']}: generator {g['name']} does not support {ex['schema']}")
    for key in ("items", "letters", "object_pool"):
        for x in p.get(key, []):
            if x not in I: E(f"{ex['id']}: {key} ref {x} missing")
    if isinstance(p.get("word_pool"), list):
        for x in p["word_pool"]:
            if x not in I: E(f"{ex['id']}: word_pool ref {x} missing")
    seqs = [ex["prompt"]["sequence"]] if "sequence" in ex["prompt"] else list(ex["prompt"]["by_gender"].values())
    for sq in seqs:
        for a in sq:
            if a.startswith("$"):
                continue
            used_aud.add(a)
            if a not in A: E(f"{ex['id']}: prompt audio {a} missing")
        if st in ("prek", "kg1") and not any(not a.startswith("$") or ".audio." in a for a in sq):
            E(f"{ex['id']}: prompt not playable as audio")
    # $target.audio.sound must exist on all possible targets
    if any(a == "$target.audio.sound" for sq in seqs for a in sq):
        targets = p.get("items") or p.get("letters") or []
        for t in targets:
            if "sound" not in I[t]["audio"]: E(f"{ex['id']}: {t} has no audio.sound")
    for lv in ex["levels"]:
        for k, (lo, hi) in [(k, LIM[k][st]) for k in LIM if k in lv]:
            if not lo <= lv[k] <= hi: E(f"{ex['id']} L{lv['level']}: {k}={lv[k]} outside {lo}-{hi} for {st}")
        if "distractors" in lv and lv["distractors"] not in DIST[st]:
            E(f"{ex['id']} L{lv['level']}: distractors {lv['distractors']} not allowed for {st}")
        if lv.get("hint") not in HINT[st]: E(f"{ex['id']} L{lv['level']}: hint not allowed for {st}")
        if "timer_s" in lv and (st != "kg2" or lv["timer_s"] < 15): E(f"{ex['id']}: bad timer")
        n_screen = lv.get("options", 0) + 2 * lv.get("pairs", 0) + lv.get("extra_b", 0) + lv.get("count", 0)
        if n_screen > SCREEN[st]: E(f"{ex['id']} L{lv['level']}: {n_screen} items on screen > {SCREEN[st]}")
    # generator feasibility
    if g["name"] == "letter_at_position":
        pool = words() if p["word_pool"] == "all" else [I[w] for w in p["word_pool"]]
        pool = [w for w in pool if STAGES.index(w["stage_min"]) <= STAGES.index(st)]
        for L in p["letters"]:
            correct = [w for w in pool if L in at_pos(w, p["position"])]
            if not correct: E(f"{ex['id']}: no word with {L} at {p['position']}")
            for lv in ex["levels"]:
                lvl = lv["level"]
                clean = [w for w in pool if L not in at_pos(w, p["position"]) and
                         (L not in w["attrs"]["letters"] or (st == "kg2" and lvl >= 3))]
                if ex["schema"] == "select":
                    need = lv["options"] - 1
                    if len(clean) < need: E(f"{ex['id']} L{lvl}: {len(clean)} distractors < {need}")
                    if lv.get("distractors") == "near":
                        near = [w for w in clean if at_pos(w, p["position"]) & set(I[L].get("similar", []))]
                        if not near: E(f"{ex['id']} L{lvl}: no near distractor for {L}")
        if ex["schema"] == "pair":
            for lv in ex["levels"]:
                if lv["pairs"] > len(p["letters"]): E(f"{ex['id']}: pairs > distinct letters (a's must be distinct)")
    if g["name"] == "same_item_faces" and ex["schema"] == "pair":
        for lv in ex["levels"]:
            if lv["pairs"] > len(p["items"]): E(f"{ex['id']}: pairs > items")
    if g["name"] == "missing_letter":
        for w in p["word_pool"]:
            if "ambiguous" in I[w].get("flags", []): E(f"{ex['id']}: ambiguous word {w}")
    if g["name"] in ("count_to", "numeral_quantity"):
        for o in p["object_pool"]:
            if "image" not in I[o]: E(f"{ex['id']}: object {o} has no image")
        for n in range(p["range"][0], p["range"][1] + 1):
            if f"num.{n}" not in I: E(f"{ex['id']}: num.{n} missing")
    if g["name"] == "sequence" and p["series"] == "numbers":
        for lv in ex["levels"]:
            if lv["count"] > p["range"][1] - p["range"][0] + 1: E(f"{ex['id']}: count > range")

for code, sk in S.items():
    if len(by_skill.get(code, set())) < 2: E(f"{code}: needs >=2 exercises with different schemas")
    if PREFIX.get(code.split(".")[0]) != sk["domain"]: E(f"{code}: domain mismatch")
    for pr in sk["prereqs"]:
        if pr not in S: E(f"{code}: prereq {pr} missing")

planet_of = {}
for i, pl in enumerate(pm):
    tot = 0
    for c in pl["skills"]:
        if c not in S: E(f"{pl['id']}: skill {c} missing"); continue
        planet_of[c] = i; tot += S[c]["light"]
    if tot < 100: E(f"{pl['id']}: light {tot} < 100")
for c in S:
    if c not in planet_of: E(f"{c}: not on any planet")
    for pr in S[c]["prereqs"]:
        if pr in planet_of and c in planet_of and planet_of[pr] > planet_of[c]: E(f"{c}: prereq on later planet")

for a in A:
    if a not in used_aud and not a.startswith("aud.fb."): E(f"audio {a} unused")
for i in IM:
    if i not in used_img: E(f"image {i} unused")
for f in ("correct_1", "correct_2", "correct_3", "try_again_1", "try_again_2", "hint"):
    if f"aud.fb.{f}" not in A: E(f"missing shared line aud.fb.{f}")

print(f"{man['curriculum_id']}: {len(skills)} skills, {len(items)} items, {len(exs)} exercises, {len(aud)} audio, {len(img)} images")
print("\n".join(errs) if errs else "PASS")
