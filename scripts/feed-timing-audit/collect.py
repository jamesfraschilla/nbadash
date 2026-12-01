#!/usr/bin/env python3
"""One-night, read-only NBA API latency collector. No credentials or raw signed URLs are logged."""
import collections, concurrent.futures, datetime as dt, gzip, hashlib, json, os, pathlib, re, signal, time
import urllib.error as ue
import urllib.parse as up
import urllib.request as ur
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

HERE=pathlib.Path(os.environ["AUDIT_OUTPUT"])
HERE.mkdir(parents=True,exist_ok=True)
ETZ=ZoneInfo("America/New_York")
DATE="2026-12-01"
DEADLINE=dt.datetime(2026,12,2,8,30,tzinfo=ETZ).timestamp()
BASE="https://api.nba.com/v0/api/"
KEY=os.environ["NBA_API_KEY"]
if not KEY:
    raise SystemExit("NBA_API_KEY is missing")
TEAM="BASE_PTS,BASE_FGM,BASE_FGA,ADV_TM_POSS,ADV_OPP_POSS,ADV_TM_OFF_RATING,ADV_TM_DEF_RATING,MISC_TM_PTS_FB,MISC_TM_PTS_2ND_CHANCE,TWH_DRIVE,TWH_SHOT_CATCH_AND_SHOOT_THREE_FGM,TWH_SHOT_CATCH_AND_SHOOT_THREE_FGA,TWH_SHOT_TRANSITION_FGM,TWH_SHOT_TRANSITION_FGA,TWH_SHOT_PULL_UP_FGA"
PLAYER="BASE_MIN,BASE_PTS,BASE_AST,BASE_REB,ADV_TM_POSS,ADV_OPP_POSS,ADV_OFF_RATING,ADV_DEF_RATING,TWH_DRIVE,TWH_SHOT_CATCH_AND_SHOOT_THREE_FGA,DEF_MATCHUP_TIME,DEF_PARTIAL_POSS"
EVENTS="SHOT_CATCH_AND_SHOOT,DRIVE,SHOT_TRANSITION"
SEEN={}
LAST={}
ELIGIBLE={}
SSE_DONE=set()
STOP=False

def stop(*_):
    global STOP
    STOP=True
signal.signal(signal.SIGTERM,stop)
signal.signal(signal.SIGINT,stop)

def iso(t=None):
    return dt.datetime.fromtimestamp(time.time() if t is None else t,dt.timezone.utc).isoformat(timespec="milliseconds")

def emit(name,item):
    with (HERE/name).open("a") as f:
        f.write(json.dumps(item,ensure_ascii=False,separators=(",",":"))+"\n")

class NoRedirect(ur.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def request(path,params=None,sse=False,pdf=False):
    target=path if pdf else (("https://api.nba.com"+path) if path.startswith("/v1/") else BASE+path)
    if params:target+="?"+up.urlencode(params)
    started=time.time()
    h={"Accept":"text/event-stream" if sse else "application/json, application/xml, */*",
       "User-Agent":"NBA-Dash-Latency-Measurement/1.0"}
    if not pdf:h["X-NBA-Api-Key"]=KEY
    if sse:h["Connection"]="keep-alive"
    try:
        req=ur.Request(target,headers=h)
        with ur.build_opener(NoRedirect).open(req,timeout=7 if sse else 12) as r:
            code=r.status
            ct=r.headers.get("Content-Type","")
            head={k:r.headers.get(k) for k in ("Date","Age","Last-Modified","Cache-Control") if r.headers.get(k)}
            if sse:
                if "text/event-stream" not in ct:return code,{"sse":False,"contentType":ct},head,started,time.time()
                try:line=r.readline(65536)
                except (TimeoutError, OSError):line=b""
                return code,{"sse":True,"dataLine":line.startswith(b"data:"),"firstLineBytes":len(line)},head,started,time.time()
            b=r.read(8000000)
        if b[:2]==b"\x1f\x8b":b=gzip.decompress(b)
        if pdf:return code,{"isPdf":b.startswith(b"%PDF"),"bytes":len(b),"sha256":hashlib.sha256(b).hexdigest()},head,started,time.time()
        try:d=json.loads(b)
        except ValueError:
            try:d=ET.fromstring(b)
            except ET.ParseError:d={"unparsedBytes":len(b),"contentType":ct}
        return code,d,head,started,time.time()
    except ue.HTTPError as e:
        return e.code,None,{},started,time.time()
    except Exception as e:
        return type(e).__name__,None,{},started,time.time()

def matching(objs,gid):
    return [o for o in objs if isinstance(o,dict) and str(o.get("gameId",gid))==gid]

def digest(v):
    return hashlib.sha256(json.dumps(v,sort_keys=True,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()[:20]

def metrics(records):
    result={}
    fields=collections.defaultdict(list)
    for rid,row in records:
        for k,v in row.items():
            if v is None or isinstance(v,(str,int,float,bool)):
                fields[k].append((str(rid),v))
    for k,vs in fields.items():
        present=[(rid,v) for rid,v in vs if v is not None and v!=""]
        amount=[float(v) for _,v in present if isinstance(v,(int,float)) and not isinstance(v,bool)]
        result[k]=[len(present),sum(v!=0 for v in amount),round(sum(amount),6) if amount else None,digest(sorted(present,key=lambda v:v[0])) if present else None]
    return result

def timeline(rows,is_modern):
    def field(row,*names):
        return next((row[k] for k in names if k in row),None)
    rows=[r for r in rows if isinstance(r,dict)]
    return {"rows":len(rows),"periods":sorted(set(int(p) for r in rows for p in [field(r,"period","Period")] if str(p or '').isdigit())),
      "gameActionClock":next((field(r,"clock","Game_clock") for r in reversed(rows) if field(r,"clock","Game_clock")),None),
      "lastScore":next(([r.get("scoreAway"),r.get("scoreHome")] for r in reversed(rows) if r.get("scoreAway") not in (None,"") and r.get("scoreHome") not in (None,"")),None),
      "maxSourceEventTime":max((r.get("timeActual") or "" for r in rows),default="") if is_modern else None,
      "latestEdit":max((r.get("edited") or "" for r in rows),default="") if is_modern else None,
      "actions":dict(collections.Counter(str(field(r,"actionType","Msg_type") or "") for r in rows)),
      "qualifiers":dict(collections.Counter(str(q) for r in rows for q in (r.get("qualifiers") or []))),
      "fouls":sum(r.get("actionType")=="foul" for r in rows),
      "whistleTags":sum(r.get("actionType")=="foul" and bool(r.get("officialId") or re.search(r"\([A-Z]\.[^)]+\)",r.get("description") or "")) for r in rows),
      "events":{str(field(r,"actionNumber","Event_Num")):[field(r,"period","Period"),field(r,"clock","Game_clock"),
          field(r,"actionType","Msg_type"),r.get("timeActual")] for r in rows if field(r,"actionNumber","Event_Num") is not None}}

def summarize(name,d,gid):
    if isinstance(d,ET.Element):
        els=list(d.iter())
        records=[(str(e.attrib.get("Person_id") or e.attrib.get("Team_id") or e.attrib.get("EventNumber") or i),e.attrib) for i,e in enumerate(els)]
        return {"root":d.tag,"rows":len(els)-1,"eventTypes":dict(collections.Counter(e.attrib["EventType"] for e in els if "EventType" in e.attrib)),"metrics":metrics(records)}
    if name.startswith("sse") or name=="gamebook":return d or {}
    if name.startswith("qt."):
        rows=[]
        group=None
        for group in ("players","teams","lineups","leagues"):
            if group in (d or {}):
                rows=matching(d[group],gid)
                break
        if not rows:return {"rows":0,"group":group}
        rec=[(o.get("playerId") or o.get("teamId") or o.get("leagueId") or i,o.get("stats") or {}) for i,o in enumerate(rows)]
        return {"rows":len(rows),"group":group,"metrics":metrics(rec),"scoreRows":sorted(set(str([r.get("teamAbbreviation"),r.get("teamScore"),r.get("opponentScore")]) for r in rows))}
    if name=="pbp":return timeline((d or {}).get("actions",[]),True)
    if name=="legacy.events":return timeline(d if isinstance(d,list) else [],False)
    if name in ("legacy.poc","legacy.roster"):
        x=d if isinstance(d,list) else []
        return {"rows":len(x),"events":[r.get("event_Num",r.get("Event_Num")) for r in x[:1500]],"periods":sorted(set(int(r.get("period",r.get("Period"))) for r in x if str(r.get("period",r.get("Period",""))).isdigit())),"fingerprint":digest(x) if x else None}
    if name.startswith("box."):
        d=d or {}
        t=[];p=[]
        for side in ("awayTeam","homeTeam"):
            team=d.get(side) or {};s=team.get("statistics") or {}
            t.append((side,s))
            p.extend((r.get("personId",i),r.get("statistics") or {}) for i,r in enumerate(team.get("players") or []))
        return {"rows":len(p),"score":[s.get("points") for _,s in t],"officials":len(d.get("officials") or []),"teamMetrics":metrics(t),"playerMetrics":metrics(p)}
    if name=="tracking.discovery":
        rows=(d or {}).get("game_streams") or []
        return {"rows":len(rows),"processors":sorted({str(r.get("processor_name") or r.get("stream_name")) for r in rows})}
    if isinstance(d,dict):
        def flatten(o,path=""):
            if isinstance(o,dict):
                for k,v in o.items():
                    if k not in ("meta","gameId","playerId","personId","teamId","updatedAt","time","url","videoUrl") and not re.search(r'(link|url)$',k,re.I):
                        yield from flatten(v,(path+"." if path else "")+k)
            elif isinstance(o,list):
                for x in o[:75]:yield from flatten(x,path+"[]")
            elif isinstance(o,(int,float)) or o is None:yield path,o
        m=metrics([(i,{k:v}) for i,(k,v) in enumerate(flatten(d))])
        return {"keys":sorted(d),"metrics":m,"rows":max((len(v) for k,v in d.items() if isinstance(v,list)),default=0)}
    return {}

def probe(job):
    gid,name,path,params,card=job
    code,d,h,started,finished=request(path,params,sse=name.startswith("sse"),pdf=name=="gamebook")
    try:s=summarize(name,d,gid) if code==200 else {}
    except Exception as e:s={"summaryError":type(e).__name__}
    events=s.pop("events",None) if name in ("pbp","legacy.events") else None
    if isinstance(events,dict):
        prior=SEEN.setdefault((gid,name),{})
        diff={eid:x for eid,x in events.items() if prior.get(eid)!=x}
        prior.update(diff)
        s["newOrCorrectedEvents"]=diff
        s["firstSeenEventCount"]=len(prior)
    emit("samples.jsonl",{"atUtc":iso(finished),"requestAtUtc":iso(started),"elapsedMs":round((finished-started)*1000),
        "gameId":gid,"probe":name,"path":path if not name.startswith("sse") else "/v1/api/trackingfeed/latest/{stream_identifier}",
        "status":code,"headers":h,"scoreboard":card,"summary":s})
    return gid,name,code,d,s

def with_card(g):
    return {"status":g["gameStatus"],"period":g.get("period"),"clock":g.get("gameClock"),"statusText":g.get("gameStatusText"),
            "away":g["awayTeam"].get("teamTricode"),"home":g["homeTeam"].get("teamTricode"),
            "score":[g["awayTeam"].get("score"),g["homeTeam"].get("score")],"seasonType":g.get("seasonType")}

def jobs_for(g,now,first_final):
    gid=g["gameId"]
    league=gid[:2]
    card=with_card(g)
    status=g["gameStatus"]
    final_age=max(0,now-first_final[gid]) if gid in first_final else 0
    if final_age>4*3600:return []
    try:tip=dt.datetime.fromisoformat(g["gameEt"]).replace(tzinfo=ETZ).timestamp()
    except (KeyError,ValueError,TypeError):tip=now
    if status==1 and tip-now>600:return []
    qbase={"LeagueId":league,"SeasonYear":g.get("seasonYear","2026-27"),"SeasonType":g.get("seasonType","Regular Season"),"Grouping":"None","GameId":gid}
    gp={"gameId":gid}
    base_cad=30 if status==2 else (45 if final_age<600 else 120 if final_age<3600 else 300) if status==3 else 90
    secondary=max(base_cad,60)
    specs=[
      ("pbp","stats/pbp",gp,base_cad),("box.traditional","stats/boxscore",{**gp,"measureType":"Traditional"},base_cad),
      ("box.advanced","stats/boxscore",{**gp,"measureType":"Advanced"},base_cad),
      ("legacy.poc","stats/poc",gp,base_cad),("legacy.events","stats/events",gp,secondary),
      ("legacy.roster","stats/rosterlineup",gp,secondary),("leaders","stats/gameleaders",gp,secondary),
      ("box.q1.advanced","stats/boxscore",{**gp,"measureType":"Advanced","rangeType":1,"startPeriod":1,"endPeriod":1},secondary),
      ("box.q1.traditional","stats/boxscore",{**gp,"measureType":"Traditional","rangeType":1,"startPeriod":1,"endPeriod":1},secondary),
      ("qt.team","querytool/game/team",{**qbase,"Measures":TEAM},base_cad),
      ("qt.player","querytool/game/player",{**qbase,"TeamGrouping":"Y","Measures":PLAYER},base_cad),
      ("qt.lineups","querytool/game/lineups",{**qbase,"LineupQuantity":5,"MeasureType":"Advanced"},secondary),
      ("qt.events","querytool/event/team",{**qbase,"PerMode":"Totals","SumScope":"Game","Events":EVENTS},secondary),
      ("tracking.discovery","tracking/game_streams",{"game_id":gid},max(secondary,120)),
    ]
    if league=="00":
        specs += [("hustle.box",f"hustlestats/{gid}_hustlestats.xml",{},secondary),("hustle.events",f"hustlestats/{gid}_HustleStatsGameEvents.xml",{},secondary)]
        if status==3:
            day=(g.get("gameCode") or DATE.replace("-","")).split("/")[0]
            specs.append(("gamebook",f"https://statsdmz.nba.com/pdfs/{day}/{day}_{card['away']}{card['home']}.pdf",{},max(secondary,120)))
    result=[]
    for name,path,params,cad in specs:
        key=(gid,name)
        previous=LAST.get(key,0)
        if now-previous>=cad-2 or ELIGIBLE.get(key)!=status:
            LAST[key]=now;ELIGIBLE[key]=status
            result.append((gid,name,path,params,card))
    return result

def main():
    emit("run.jsonl",{"event":"start","atUtc":iso(),"dateEt":DATE,"deadlineEt":dt.datetime.fromtimestamp(DEADLINE,ETZ).isoformat(),"pid":os.getpid()})
    games={};first_final={};tick=0
    if (HERE/"scoreboard.jsonl").exists():
        with (HERE/"scoreboard.jsonl").open() as past:
            for line in past:
                row=json.loads(line)
                for game in row["games"]:
                    if game["status"]==3:
                        first_final.setdefault(game["gameId"],dt.datetime.fromisoformat(row["atUtc"]).timestamp())
    cutoff=min(DEADLINE,time.time()+60*float(os.environ["AUDIT_RUN_MINUTES"]))
    with concurrent.futures.ThreadPoolExecutor(max_workers=7) as pool:
        while not STOP and time.time()<cutoff:
            since=time.monotonic();now=time.time()
            for league in ("00","20"):
                code,data,headers,start,end=request("scores/scoreboard/date",{"leagueId":league,"gameDate":DATE})
                rows=(data or {}).get("scoreboard",{}).get("games",[]) if code==200 else []
                emit("scoreboard.jsonl",{"atUtc":iso(end),"requestAtUtc":iso(start),"leagueId":league,"status":code,"headers":headers,"games":[{"gameId":g["gameId"],"tipEt":g.get("gameEt"),**with_card(g)} for g in rows]})
                for g in rows:
                    games[g["gameId"]]=g
                    if g["gameStatus"]==3:first_final.setdefault(g["gameId"],end)
            jobs=[job for g in games.values() for job in jobs_for(g,now,first_final)]
            if tick%8==0:
                for league in ("00","20"):
                    jobs.append((league,"stats.status","stats/gamedatastatuslog",{"leagueId":league,"timestamp":DATE},{}))
            for gid,name,code,d,s in pool.map(probe,jobs):
                if name!="tracking.discovery" or code!=200:continue
                rows=d.get("game_streams") or []
                for keyterm in ("ShotDetailsLive","MatchupsLive","ShotDetailsProcessed"):
                    x=next((r for r in rows if str(r.get("processor_name")).endswith(keyterm)),None)
                    if not x:continue
                    a=(x.get("actions") or {}).get("subscribe_latest") or {}
                    path=a.get("url") or ""
                    if path.startswith("/v1/api/trackingfeed/latest/") and (gid,keyterm) not in SSE_DONE:
                        SSE_DONE.add((gid,keyterm))
                        pool.submit(probe,(gid,"sse."+keyterm,path,{},with_card(games[gid])))
            tick+=1
            if tick==1 or tick%20==0:
                print(f"Heartbeat: {iso()}, {len(games)} games, {len(first_final)} finals, {len(jobs)} probes",flush=True)
            if os.environ.get("AUDIT_SMOKE")=="1":
                if len(games)!=13:
                    raise SystemExit("Expected 13 games from the keyed scoreboards")
                break
            (HERE/"heartbeat.json").write_text(json.dumps({"atUtc":iso(),"games":len(games),"probesThisTick":len(jobs),"ticks":tick,"finals":{k:iso(v) for k,v in first_final.items()}},indent=2))
            if len(games)>=13 and len(first_final)==len(games) and all(time.time()-t>=4*3600 for t in first_final.values()):break
            # Short waits let the launch service stop the process cleanly.
            while not STOP and time.monotonic()-since<30:time.sleep(1)
    emit("run.jsonl",{"event":"stop","atUtc":iso(),"stoppedBySignal":STOP,"trackedGames":len(games),"finals":len(first_final)})

if __name__=="__main__":
    main()
