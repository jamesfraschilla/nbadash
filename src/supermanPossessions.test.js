import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSupermanPossessions, summarizeSuperman, taggedSupermanPossessions } from './supermanPossessions.js';
const WAS=1610612764,OPP=1610612739;
const action=(n,type,team,extra={})=>({actionNumber:n,orderNumber:n,period:1,clock:'PT05M00.00S',actionType:type,teamId:team,possession:team,...extra});
const game=actions=>({gameId:'0022600999',gameStatus:3,homeTeam:{teamId:WAS},awayTeam:{teamId:OPP},playByPlayActions:actions});
const indexFor=actions=>buildSupermanPossessions(game(actions));
const defensive=index=>index.possessions.filter(p=>p.defendingTeamId===String(WAS));
test('a missed three, OREB, another miss, and defensive board are one tagged possession from either event',()=>{
 const a=[action(1,'3pt',OPP,{shotResult:'Missed'}),action(2,'rebound',OPP,{subType:'offensive'}),action(3,'2pt',OPP,{shotResult:'Missed'}),action(4,'rebound',WAS,{subType:'defensive',possession:WAS}),action(5,'2pt',WAS,{shotResult:'Made'})];
 const index=indexFor(a);assert.equal(index.byAction.get('1'),index.byAction.get('4'));
 const tags=[1,2,3,4].map(n=>({game_id:'0022600999',defending_team_id:WAS,anchor_action_number:n,active:true}));
 const selected=taggedSupermanPossessions(index,tags,WAS);assert.equal(selected.length,1);
 const s=summarizeSuperman(selected);assert.equal(s.possessions,1);assert.equal(s.points,0);assert.equal(s.threesAttempted,1);assert.equal(s.drebPercent,50);
 assert.equal(taggedSupermanPossessions(index,tags,WAS,'q2').length,0);
 assert.equal(taggedSupermanPossessions(index,tags.map(t=>({...t,game_id:'0022600000'})),WAS).length,0);
});
for(const [attempts,expected] of [[2,1.5],[3,2.3]])test(`${attempts}-shot shooting foul replaces actual FT points with ${expected}`,()=>{
 const a=[action(1,'foul',WAS,{descriptor:'shooting',possession:OPP,qualifiers:[`${attempts}freethrow`],foulDrawnPersonId:99}),...Array.from({length:attempts},(_,i)=>action(i+2,'freethrow',OPP,{subType:`${i+1}of${attempts}`,shotResult:'Made',personId:99}))];
 const index=indexFor(a);assert.equal(index.byAction.get('1'),index.byAction.get('2'));const s=summarizeSuperman(defensive(index));assert.equal(s.points,expected);assert.equal(s.possessions,1);assert.equal(s.drebPercent,null);
});
for(const [kind,points]of[['2pt',2.75],['3pt',3.75]])test(`${kind} and-one credits the made basket and .75 irrespective of FT result`,()=>{
 for(const shotResult of['Made','Missed']){
 const a=[action(1,kind,OPP,{shotResult:'Made',personId:99}),action(2,'foul',WAS,{descriptor:'shooting',possession:OPP,qualifiers:['1freethrow'],foulDrawnPersonId:99}),action(3,'freethrow',OPP,{subType:'1of1',personId:99,shotResult}),action(4,'rebound',WAS,{subType:'defensive'})];
 const s=summarizeSuperman(defensive(indexFor(a)));assert.equal(s.points,points);assert.equal(s.possessions,1);assert.equal(s.defensiveRebounds,0);
 }
});
test('turnover and its steal count once; a new offensive possession remains separate',()=>{
 const index=indexFor([action(1,'turnover',OPP),action(2,'steal',WAS),action(3,'turnover',WAS),action(4,'3pt',OPP,{shotResult:'Made'})]);
 assert.equal(index.byAction.get('1'),index.byAction.get('2'));const s=summarizeSuperman(defensive(index));assert.equal(s.possessions,2);assert.equal(s.turnovers,1);assert.equal(s.tovPercent,50);assert.equal(s.ppp,1.5);
});
test('secured team DREB counts, FT/dead-ball rebounds do not; no tags yield pending rates',()=>{
 const a=[action(1,'2pt',OPP,{shotResult:'Missed'}),action(2,'rebound',WAS,{subType:'defensive',personId:0}),action(3,'turnover',WAS),action(4,'freethrow',OPP,{subType:'1of2',shotResult:'Missed'}),action(5,'rebound',WAS,{subType:'defensive',qualifiers:['deadball']}),action(6,'freethrow',OPP,{subType:'2of2',shotResult:'Missed'}),action(7,'rebound',WAS,{subType:'defensive'})];
 const s=summarizeSuperman(defensive(indexFor(a)));assert.equal(s.defensiveRebounds,1);assert.equal(s.missedFieldGoals,1);assert.equal(s.drebPercent,100);
 const z=summarizeSuperman([]);assert.equal(z.ppp,null);assert.equal(z.tovPercent,null);assert.equal(z.possessions,0);
});
test('live missed shot and offensive rebound stay open; period ends never merge possessions',()=>{
 const g=game([action(1,'2pt',OPP,{shotResult:'Missed'}),action(2,'rebound',OPP,{subType:'offensive'})]);g.gameStatus=2;
 assert.equal(defensive(buildSupermanPossessions(g))[0].complete,false);
 g.playByPlayActions.push(action(3,'2pt',OPP,{period:2,shotResult:'Made'}));assert.equal(defensive(buildSupermanPossessions(g)).length,2);
});

test('NBA explicitly marked turnover heaves count as turnovers rather than field-goal misses',()=>{
 const s=summarizeSuperman(defensive(indexFor([action(1,'heave',OPP,{qualifiers:['fromturnover']})])));
 assert.equal(s.possessions,1);assert.equal(s.turnovers,1);assert.equal(s.tovPercent,100);assert.equal(s.missedFieldGoals,0);
});
