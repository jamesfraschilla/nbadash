import { test, expect } from '@playwright/test';
const WAS=1610612764,OPP=1610612739,ID='0022600999';
const a=(n,type,team,extra={})=>({actionNumber:n,orderNumber:n,period:1,clock:'PT06M00.00S',teamId:team,possession:team,actionType:type,description:`Play ${n}`,shotDistance:4,...extra});
const actions=[a(1,'3pt',OPP,{shotResult:'Missed'}),a(2,'rebound',OPP,{subType:'offensive'}),a(3,'2pt',OPP,{shotResult:'Made'}),a(4,'turnover',WAS),
 a(5,'foul',WAS,{descriptor:'shooting',possession:OPP,qualifiers:['2freethrow'],foulDrawnPersonId:99}),
 a(6,'freethrow',OPP,{subType:'1of2',shotResult:'Made',personId:99}),a(7,'freethrow',OPP,{subType:'2of2',shotResult:'Made',personId:99}),
 a(8,'2pt',WAS,{shotResult:'Made'}),a(9,'3pt',OPP,{shotResult:'Missed'}),a(10,'rebound',WAS,{subType:'defensive'}),a(11,'turnover',WAS),
 a(12,'turnover',OPP),a(13,'steal',WAS),a(14,'3pt',OPP,{period:2,shotResult:'Made'})];
const game={gameId:ID,gameStatus:3,period:4,gameClock:'PT00M00.00S',seasonYear:'2026-27',
 homeTeam:{teamId:WAS,teamTricode:'WAS',teamName:'Wizards',score:2},awayTeam:{teamId:OPP,teamTricode:'CLE',teamName:'Cavaliers',score:7},
 boxScore:{home:{teamId:WAS,players:[],totals:{}},away:{teamId:OPP,players:[],totals:{}}},
 teamStats:{home:{},away:{}},feedAvailability:{source:'nba-api',limited:false},playByPlayActions:actions,officials:[]};
async function setup(context,store){
 await context.route('**/functions/v1/game-metadata',r=>r.fulfill({json:{game}}));
 await context.route('**/functions/v1/scoreboard',r=>r.fulfill({json:[]}));
 await context.route(/\.(png|webp|jpe?g)(\?.*)?$/,r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'}));
 await context.route('**/boxscore_*.json',r=>r.fulfill({json:{}}));
 await context.route('**/rest/v1/game_superman_tags*',r=>r.fulfill({json:store.rows}));
 await context.route('**/rest/v1/rpc/set_game_superman_tag',r=>{
  if(store.fail){store.fail=false;return r.fulfill({status:503,json:{message:'Test save unavailable'}});}
  const b=r.request().postDataJSON();let row=store.rows.find(t=>t.anchor_action_number===b.p_anchor);
  if(!row){row={game_id:b.p_game_id,defending_team_id:b.p_defending_team_id,anchor_action_number:b.p_anchor,revision:0};store.rows.push(row);}
  Object.assign(row,{active:b.p_active,period:b.p_period,selected_action_number:b.p_selected,revision:row.revision+1});
  return r.fulfill({json:{row,conflict:false}});
 });
}
async function hold(page,number,wheel=false){
 const row=wheel?page.getByRole('region',{name:'Play-by-play wheel'}).locator('[data-superman-event="'+number+'"]')
  :page.locator('[data-superman-event="'+number+'"]');
 await row.scrollIntoViewIfNeeded();
 await page.waitForTimeout(350);
 await row.dispatchEvent(wheel?'mousedown':'pointerdown',{button:0,clientX:100,clientY:100});
 await page.waitForTimeout(wheel?1100:550);
 await row.dispatchEvent(wheel?'mouseup':'pointerup',{button:0});
 await expect(page.getByRole('dialog')).toBeVisible();
}
const card=page=>page.getByRole('region',{name:'Superman stats'});

test('shared tags work from wheel and page, deduplicate full possessions, and remove without saving a private note',async({page,context,browser})=>{
 const store={rows:[]};await setup(context,store);await page.goto('#/g/'+ID);
 await expect(card(page).locator('thead th')).toHaveText(['Possessions','PPP','3P','DREB%','TOV%']);
 await expect(card(page).locator('tbody td')).toHaveText(['0','—','0/0','—','—']);
 await hold(page,10,true);await page.getByRole('button',{name:'“Superman” possession',exact:true}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(card(page).locator('tbody td')).toHaveText(['1','0.00','0/1','100.0%','0.0%']);
 const other=await browser.newContext();await setup(other,store);const list=await other.newPage();await list.goto('#/g/'+ID+'/events');
 await hold(list,2);await list.getByRole('button',{name:'“Superman” possession',exact:true}).click();
 await page.reload();await expect(card(page).locator('tbody td')).toHaveText(['2','1.00','0/2','50.0%','0.0%']);
 await hold(list,1);await list.getByRole('button',{name:'Remove Superman possession'}).click();
 await page.reload();await expect(card(page).locator('tbody td')).toHaveText(['1','0.00','0/1','100.0%','0.0%']);
 await other.close();
});

test('weighted fouls, turnovers and period filters update the single stat row; failed saves preserve totals',async({page,context})=>{
 const store={rows:[]};await setup(context,store);await page.goto('#/g/'+ID);
 for(const n of[5,12,14]){await hold(page,n,true);await page.getByRole('button',{name:'“Superman” possession',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);}
 await expect(card(page).locator('tbody td')).toHaveText(['3','1.50','1/1','—','33.3%']);
 await page.getByRole('combobox').filter({has:page.getByRole('option',{name:'All Segments',exact:true})}).first().selectOption('q2');
 await expect(card(page).locator('tbody td')).toHaveText(['1','3.00','1/1','—','0.0%']);
 await page.getByRole('combobox').filter({has:page.getByRole('option',{name:'All Segments',exact:true})}).first().selectOption('all');
 store.fail=true;await hold(page,9,true);await page.getByRole('button',{name:'“Superman” possession',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Test save unavailable');
 await expect(card(page).locator('tbody td').first()).toHaveText('3');
});
