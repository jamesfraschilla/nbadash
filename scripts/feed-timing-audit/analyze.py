#!/usr/bin/env python3
"""Summarize the one-night audit without credentials or network requests."""
import argparse, collections as c, csv, datetime as dt, json, os, pathlib, statistics, time

ROOT=pathlib.Path(os.environ["AUDIT_OUTPUT"])
FINISH=dt.datetime.fromisoformat("2026-12-02T08:40:00-05:00").timestamp()

def records(name):
    f=ROOT/name
    if not f.exists():return
    with f.open() as src:
        for line in src:
            try:yield json.loads(line)
            except json.JSONDecodeError:continue

def stamp(x):
    if not isinstance(x,str) or not x:return None
    try:return dt.datetime.fromisoformat(x.replace("Z","+00:00")).timestamp()
    except ValueError:return None

def middle(xs):
    return round(statistics.median(xs),1) if xs else None

def summary_metrics(s):
    for bucket in ("teamMetrics","playerMetrics","metrics"):
        for k,v in (s.get(bucket) or {}).items():
            if isinstance(v,list) and len(v)==4:yield bucket+"."+k,v

def is_usable(probe,s):
    if probe=="gamebook":return bool(s.get("isPdf"))
    if probe.startswith("sse."):return bool(s.get("sse") and s.get("dataLine"))
    if probe.startswith("box."):
        if not s.get("rows"):return False
        pos=(s.get("teamMetrics") or {}).get("poss",[0])
        return bool(pos[0]) if probe.endswith("advanced") else any(isinstance(x,int) for x in s.get("score") or [])
    if probe=="leaders":return any(v[0] for _,v in summary_metrics(s))
    return bool(s.get("rows"))

def timing(ts,start,final):
    if ts is None:return "Unavailable in samples"
    if start is None:return "Start not observed"
    if ts<start:return "Pregame"
    if final is None or ts<final:return "During play"
    delay=(ts-final)/60
    if delay<1:return "By first minute after observed final"
    if delay<=10:return "1–10 minutes after observed final"
    if delay<60:return "10–60 minutes after observed final"
    return "1+ hours after observed final"

def run():
    board=c.defaultdict(list)
    for page in records("scoreboard.jsonl"):
        if page.get("status")!=200:continue
        t=stamp(page["atUtc"])
        for g in page["games"]:board[g["gameId"]].append((t,g))
    starts={gid:next((t for t,g in gs if g["status"]==2),None) for gid,gs in board.items()}
    finals={gid:next((t for t,g in gs if g["status"]==3),None) for gid,gs in board.items()}
    score_changes={}
    for gid,seq in board.items():
        last=None
        for t,g in seq:
            score=tuple(g.get("score") or [])
            if g["status"]==2 and score!=last:
                score_changes.setdefault(gid,{})[score]=t
                last=score
    byprobe=c.defaultdict(list)
    for row in records("samples.jsonl"):
        row["t"]=stamp(row["atUtc"])
        if row["t"] is not None:byprobe[(row["gameId"],row["probe"])].append(row)
    ep=[]; per_metric=[]; evidence=[]
    for (gid,probe),rr in sorted(byprobe.items()):
        rr.sort(key=lambda r:r["t"]); first_game=starts.get(gid); final=finals.get(gid)
        hit=[r for r in rr if r["status"]==200 and is_usable(probe,r["summary"])]
        first=hit[0] if hit else None
        during=[r for r in rr if (r.get("scoreboard") or {}).get("status")==2]
        post=[r for r in rr if final is not None and r["t"]>=final]
        event_lags=[]; score_diffs=[]; observed=set(); event_ids=set()
        if probe=="pbp":
            for i,r in enumerate(hit):
                for aid,v in r["summary"].get("newOrCorrectedEvents",{}).items():
                    unique=aid not in event_ids
                    event_ids.add(aid)
                    if not i or not unique or (r.get("scoreboard") or {}).get("status")!=2:continue
                    source=stamp(v[3])
                    if source is not None and 0<=r["t"]-source<=900:event_lags.append(r["t"]-source)
        if probe in ("box.traditional","pbp"):
            for r in during:
                rs=r["summary"].get("score") or r["summary"].get("lastScore") or []
                try:score=tuple(int(x) for x in rs)
                except (TypeError,ValueError):continue
                if len(score)!=2 or score not in score_changes.get(gid,{}) or score in observed:continue
                observed.add(score);score_diffs.append(r["t"]-score_changes[gid][score])
        ep.append({"gameId":gid,"league":gid[:2],"probe":probe,"samples":len(rr),"liveSamples":len(during),
          "usableLiveSamples":sum(r["status"]==200 and is_usable(probe,r["summary"]) for r in during),
          "httpStatuses":dict(c.Counter(str(r["status"]) for r in rr)),
          "firstUsableAtUtc":first["atUtc"] if first else None,
          "firstUsableClock":(first.get("scoreboard") or {}).get("statusText") if first else None,
          "lastSampleAtUtc":rr[-1]["atUtc"],"observedFinalAt":final,
          "observedMinutesAfterFinal":round((first["t"]-final)/60,2) if final and first and first["t"]>=final else None,
          "availability":timing(first["t"] if first else None,first_game,final),
          "pbpEventLagMedianSec":middle(event_lags),"pbpLagEventCount":len(event_lags),
          "scoreLagVsScoreboardMedianSec":middle(score_diffs),"matchedScoreChanges":len(score_diffs),"postFinalSamples":len(post)})
        keys={}
        for r in rr:
            if r["status"]!=200:continue
            for key,v in summary_metrics(r["summary"]):
                b=keys.setdefault(key,{"firstPresent":None,"firstNumeric":None,"firstNonzero":None,"liveSamples":0,"liveChanges":0,"hash":None})
                if not v[0]:continue
                if not b["firstPresent"]:b["firstPresent"]=r["t"]
                if v[2] is not None and not b["firstNumeric"]:b["firstNumeric"]=r["t"]
                if v[1] and not b["firstNonzero"]:b["firstNonzero"]=r["t"]
                if (r.get("scoreboard") or {}).get("status")==2:
                    b["liveSamples"]+=1
                    if b["hash"] is not None and b["hash"]!=v[3]:b["liveChanges"]+=1
                b["hash"]=v[3]
        for key,b in keys.items():
            del b["hash"]
            anchor=b["firstNumeric"] or b["firstPresent"]
            per_metric.append({"gameId":gid,"league":gid[:2],"probe":probe,"field":key,**b,
                "availability":timing(anchor,first_game,final),
                "minutesAfterObservedFinal":round((anchor-final)/60,2) if anchor and final and anchor>=final else None})
        if first: evidence.append({"game":gid,"probe":probe,"firstAt":first["atUtc"],"gameClock":first.get("scoreboard"),"summaryKeys":list(first["summary"])})
    rollup=c.defaultdict(list)
    for r in ep:rollup[(r["league"],r["probe"])].append(r)
    endpoints=[]
    for (lg,p),group in sorted(rollup.items()):
        post=[r["observedMinutesAfterFinal"] for r in group if r["observedMinutesAfterFinal"] is not None]
        row={"league":lg,"probe":p,"gamesSampled":len(group),
          "gamesWithLiveCoverage":sum(r["usableLiveSamples"]>0 for r in group),
          "gamesWithLiveAttempts":sum(r["liveSamples"]>0 for r in group),
          "availabilityCounts":dict(c.Counter(r["availability"] for r in group)),
          "medianMinutesAfterObservedFinal":middle(post),
          "minMinutesAfterObservedFinal":min(post) if post else None,
          "maxMinutesAfterObservedFinal":max(post) if post else None}
        endpoints.append(row)
    report={"generatedAtUtc":dt.datetime.now(dt.timezone.utc).isoformat(),"runs":list(records("run.jsonl")),
      "games":{gid:{"firstObservedLive":starts[gid],"firstObservedFinal":finals[gid],
                     "firstSample":v[0][1],"lastSample":v[-1][1],"scoreboardSamples":len(v)} for gid,v in board.items()},
      "notes":["An endpoint being available during play is distinct from tracking new events quickly.",
               "First availability is interval-censored by polling. The first observed final is not the exact buzzer.",
               "Early G League games were already in Q3 at the first sample. Their initial readings do not measure tipoff availability or event lag.",
               "Live event lag uses NBA timeActual, which is the provider timestamp. Score comparisons use first matched scoreboard scores.",
               "Query Tool requests cover selected core counts, ratings and tracking metrics. Context keys and zero-only measures are not evidence of a live update."],
      "endpointRollup":endpoints,"endpointGameResults":ep}
    (ROOT/"latency-summary.json").write_text(json.dumps(report,indent=2,ensure_ascii=False))
    for file, rows in (("endpoint-game-results.csv",ep),("metric-game-results.csv",per_metric)):
        if not rows:continue
        with (ROOT/file).open("w",newline="") as f:
            w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
    print("Games",len(board),"endpoint-game observations",len(ep),"metric-game observations",len(per_metric))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--wait",action="store_true")
    a=p.parse_args()
    if a.wait:
        while time.time()<FINISH and not any(r.get("event")=="stop" for r in records("run.jsonl")):time.sleep(45)
    run()
