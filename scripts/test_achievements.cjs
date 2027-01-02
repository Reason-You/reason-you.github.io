const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,filename)=>{module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},fileName:filename}).outputText,filename)};
const {ACHIEVEMENTS,ACHIEVEMENT_STORAGE_KEY,isSkyAchievement}=require('../src/lib/achievements/definitions.ts');
const {evaluateAchievements,countPinnedConstellations,hasDawnCrossingInDay,hasDawnCrossingInRange,hasTwilightCycleInRange,createTrailDawnTracker,advanceTrailDawnTracker,isSouthPoleTrailView}=require('../src/lib/achievements/evaluate.ts');
const {SPECIAL_EXCLUSIONS,sampleMarshmallowOutcome,roastTimings}=require('../src/lib/achievements/marshmallow.ts');
const {campfireReducer,INITIAL_CAMPFIRE,observationFacing,sampleFireballPityTarget}=require('../src/lib/achievements/session.ts');
const {parseAchievementRecord,loadAchievementRecord,saveAchievementRecord,emptyAchievementRecord}=require('../src/lib/achievements/persistence.ts');
const {selectActiveAchievementNotice,useAchievementStore}=require('../src/lib/stores/achievementStore.ts');
const {createMarshmallowMeteor,meteorPosition,meteorFrame}=require('../src/lib/sky/marshmallow-meteor.ts');
const {BACKGROUND_METEOR,meteorPhotometry}=require('../src/lib/sky/meteor-appearance.ts');
const {constellationForStarId,toggleConstellationSelection}=require('../src/lib/sky/constellations.ts');
const {getGeometricSunAltitude,solarSkyState}=require('../src/lib/sky/astro.ts');
const {createLookUpCamera}=require('../src/lib/sky/look-up.ts');
const taste='a-taste-of-the-stars',wish='make-a-wish-at-the-marshmallowids',fourSkies='four-skies-one-campfire';
const polaris='the-star-that-stayed',dawn='until-the-stars-fade',constellations='drawing-in-starlight';
const milestones=[10,20,30,42,64,75,88,99,100];
const event=(eaten,outcome='normal',meteorReleased=false)=>({type:'marshmallow',eaten,outcome,meteorReleased,origin:{x:720,y:700}});
const confirm=(s,roll=.4,extra={})=>{s=campfireReducer(s,{type:'roast',roll,...extra});s=campfireReducer(s,{type:'ready'});s=campfireReducer(s,{type:'eat',origin:{x:720,y:700}});return campfireReducer(s,{type:'confirm'})};

test('fifteen discoveries: six play/sky discoveries first, followed by nine quantity milestones',()=>{
 assert.equal(ACHIEVEMENTS.length,15);assert.equal(new Set(ACHIEVEMENTS.map(a=>a.icon)).size,15);
 assert.deepEqual(ACHIEVEMENTS.slice(0,6).map(a=>a.id),[taste,wish,fourSkies,polaris,dawn,constellations]);
 assert.deepEqual(ACHIEVEMENTS.slice(6).map(a=>a.milestone),milestones);
 assert.equal(ACHIEVEMENTS.find(a=>a.id===wish).name,'Make a Wish at the Marshmallowids');
 assert.equal(ACHIEVEMENTS.find(a=>a.id===taste).name,'A Taste of the Stars');
 assert.ok(!ACHIEVEMENTS.some(a=>a.id==='halfway-to-the-end-of-the-universe'||a.id==='a-little-too-close-to-the-sun'));
 for(const a of ACHIEVEMENTS){
  assert.ok(typeof a.hint==='string'&&a.hint.length>10,`hint present for ${a.id}`);
  assert.ok(!a.hint.includes(a.name),`hint does not spoil achievement name for ${a.id}`);
 }
});
test('sky achievement classification covers all four sky discoveries only',()=>{
 for(const id of [fourSkies,polaris,dawn,constellations])assert.equal(isSkyAchievement(id),true);
 for(const id of [taste,wish,'cosmic-roaster','at-the-end-of-the-universe'])assert.equal(isSkyAchievement(id),false);
});
test('one mutually exclusive draw follows 82/12/3/3 percentages and exact boundaries',()=>{
 const counts={normal:0,starlit:0,fireball:0,burnt:0};for(let i=0;i<10000;i++)counts[sampleMarshmallowOutcome(1,i/10000)]++;
 assert.deepEqual(counts,{normal:8200,starlit:1200,fireball:300,burnt:300});
 assert.equal(sampleMarshmallowOutcome(1,.819999),'normal');assert.equal(sampleMarshmallowOutcome(1,.82),'starlit');assert.equal(sampleMarshmallowOutcome(1,.94),'fireball');assert.equal(sampleMarshmallowOutcome(1,.97),'burnt');
});
test('important counts and forty always stay normal; fifty can be special',()=>{
 assert.deepEqual(SPECIAL_EXCLUSIONS,[10,20,30,40,42,64,75,88,99,100]);
 for(const n of SPECIAL_EXCLUSIONS)for(const roll of [0,.85,.95,.99])assert.equal(sampleMarshmallowOutcome(n,roll),'normal');
 assert.equal(sampleMarshmallowOutcome(50,.95),'fireball');assert.deepEqual(evaluateAchievements(event(40),[]),[]);assert.deepEqual(evaluateAchievements(event(50),[]),[]);
});
test('confirmed exact milestones award once; none after one hundred',()=>{
 const unlocked=[];for(let n=1;n<=125;n++){const ids=evaluateAchievements(event(n),unlocked);assert.deepEqual(ids,milestones.includes(n)?[ACHIEVEMENTS.find(a=>a.milestone===n).id]:[]);unlocked.push(...ids)}assert.equal(unlocked.length,9);
});
test('any starlight awards Taste; only a successfully released rare fireball awards Wish',()=>{
 assert.deepEqual(evaluateAchievements(event(1,'starlit',true),[]),[taste]);
 assert.deepEqual(evaluateAchievements(event(1,'fireball',false),[]),[taste]);
 assert.deepEqual(evaluateAchievements(event(1,'fireball',true),[]),[wish,taste]);
 assert.deepEqual(evaluateAchievements(event(2,'fireball',true),[wish,taste]),[]);
 assert.deepEqual(evaluateAchievements(event(1,'burnt'),[]),[]);
});
test('settled looks award the four skies independently from marshmallow discoveries',()=>{
 const e={type:'look',directions:['east','south','west','north','east']};
 assert.deepEqual(evaluateAchievements(e,[]),[fourSkies]);
 assert.deepEqual(evaluateAchievements(e,[fourSkies]),[]);
 assert.deepEqual(evaluateAchievements(event(42),[]),['the-answer-was-marshmallows']);
 for(const missing of ['south','west','north','east'])assert.deepEqual(evaluateAchievements({...e,directions:e.directions.filter(d=>d!==missing)},[]),[]);
});
test('new sky achievements evaluate Polaris, dawn, and three currently-pinned constellations cleanly',()=>{
 assert.deepEqual(evaluateAchievements({type:'polaris',found:false},[]),[]);
 assert.deepEqual(evaluateAchievements({type:'polaris',found:true},[]),[polaris]);
 assert.deepEqual(evaluateAchievements({type:'polaris',found:true},[polaris]),[]);

 assert.deepEqual(evaluateAchievements({type:'dawn',reachedDawn:false},[]),[]);
 assert.deepEqual(evaluateAchievements({type:'dawn',reachedDawn:true},[]),[dawn]);
 assert.deepEqual(evaluateAchievements({type:'dawn',reachedDawn:true},[dawn]),[]);

 assert.deepEqual(evaluateAchievements({type:'constellations',constellationCount:2},[]),[]);
 assert.deepEqual(evaluateAchievements({type:'constellations',constellationCount:3},[]),[constellations]);
 assert.deepEqual(evaluateAchievements({type:'constellations',constellationCount:4},[constellations]),[]);
});
test('countPinnedConstellations ignores stale unpinned constellations, duplicates, and unmapped stars',()=>{
 // Rigel (Orion: 24378), Betelgeuse (Orion: 27919), Sirius (Canis Major: 32263), Procyon (Canis Minor: 37173), Capella (Auriga: 24549)
 let state={pinnedIds:[],constellationIds:[]};
 state=toggleConstellationSelection(state.pinnedIds,state.constellationIds,24378);
 state=toggleConstellationSelection(state.pinnedIds,state.constellationIds,32263);
 state=toggleConstellationSelection(state.pinnedIds,state.constellationIds,24378); // unpin Rigel
 state=toggleConstellationSelection(state.pinnedIds,state.constellationIds,37173);
 assert.equal(state.constellationIds.length,3,'display state retains historical constellation while stars remain pinned');
 assert.equal(countPinnedConstellations(state.pinnedIds,constellationForStarId),2,'achievement counter only counts currently pinned constellations');
 assert.equal(countPinnedConstellations([24378,24378,-1,99999999],constellationForStarId),1,'repeated and unmapped star IDs do not inflate constellation count');
 state=toggleConstellationSelection(state.pinnedIds,state.constellationIds,24549);
 assert.equal(countPinnedConstellations(state.pinnedIds,constellationForStarId),3,'three distinct currently pinned constellations qualify');
});
test('dawn crossing detector catches short high-latitude nights, grazing dips, and distinguishes polar day/night',()=>{
 const fudan={latitude:31.2989,longitude:121.5014};
 const startMs=Date.parse('2026-01-15T13:00:00Z');
 const fudanGeo=ms=>getGeometricSunAltitude(new Date(ms),fudan);
 assert.equal(hasDawnCrossingInDay(startMs,fudanGeo),true);
 assert.equal(hasDawnCrossingInRange(startMs,startMs,fudanGeo),false,'empty interval returns false');
 // Geometric altitude has no refraction uplift compared to apparent solarSkyState near -6 deg.
 const dawnInstant=new Date('2026-01-15T22:24:00Z');
 assert.ok(getGeometricSunAltitude(dawnInstant,fudan)<solarSkyState(dawnInstant,fudan).sunAltitude);

 // Grazing 25-second dip below -6° between two 1-minute sample boundaries is still detected.
 const base=1_700_000_000_000;
 const grazingDip=ms=>{
  const dt=(ms-(base+30_000))/1000;
  return -6.01+(dt*dt)/25000;
 };
 assert.ok(grazingDip(base)>-6&&grazingDip(base+60_000)>-6&&grazingDip(base+30_000)<-6);
 assert.equal(hasDawnCrossingInRange(base,base+60_000,grazingDip),true,'grazing sub-minute dip detected');
 assert.equal(hasDawnCrossingInRange(base+20_000,base+50_000,grazingDip),true,'partial sub-minute range detected');

 // Real high-latitude shallow summer night still detects civil dawn.
 const shetland={latitude:59.95,longitude:-1.4};
 assert.equal(hasDawnCrossingInDay(Date.parse('2026-06-21T12:00:00Z'),ms=>getGeometricSunAltitude(new Date(ms),shetland)),true,'short high-latitude night skim still detects real dawn');
 // Grazing apparent-altitude trajectory from Codex repro (59.959953N, 0E, 2026-06-21 12:00:30).
 const grazingSite={latitude:59.959953,longitude:0};
 assert.equal(hasDawnCrossingInDay(Date.parse('2026-06-21T12:00:30Z'),ms=>solarSkyState(new Date(ms),grazingSite).sunAltitude),true,'25-second grazing skim detected');

 // Real winter grazing noon peak above -6° (72.560476N & 72.560472N, 0E, 2026-12-21) detected over both 1-min and 1-hour ranges.
 const winterGrazing={latitude:72.560476,longitude:0};
 const winterGeo=ms=>getGeometricSunAltitude(new Date(ms),winterGrazing);
 assert.equal(hasDawnCrossingInRange(Date.parse('2026-12-21T11:57:30Z'),Date.parse('2026-12-21T11:58:30Z'),winterGeo),true,'1-min winter grazing peak detected');
 assert.equal(hasDawnCrossingInRange(Date.parse('2026-12-21T11:27:30Z'),Date.parse('2026-12-21T12:27:30Z'),winterGeo),true,'1-hour winter grazing peak detected');
 const winterReducedSite={latitude:72.560472,longitude:0};
 const winterReducedGeo=ms=>getGeometricSunAltitude(new Date(ms),winterReducedSite);
 assert.equal(hasDawnCrossingInRange(Date.parse('2026-12-21T11:57:30Z'),Date.parse('2026-12-21T11:58:30Z'),winterReducedGeo),true,'1-min reduced-motion winter grazing peak detected');
 assert.equal(hasDawnCrossingInRange(Date.parse('2026-12-21T11:27:33Z'),Date.parse('2026-12-21T12:27:33Z'),winterReducedGeo),true,'reduced-motion 1-hour winter grazing peak detected');
 const winterBelowOnly={latitude:72.560490,longitude:0};
 const winterBelowGeo=ms=>getGeometricSunAltitude(new Date(ms),winterBelowOnly);
 assert.equal(hasDawnCrossingInRange(Date.parse('2026-12-21T11:57:30Z'),Date.parse('2026-12-21T11:58:30Z'),winterBelowGeo),false,'sub-threshold winter noon stays false over 1 min');
 assert.equal(hasDawnCrossingInRange(Date.parse('2026-12-21T11:27:33Z'),Date.parse('2026-12-21T12:27:33Z'),winterBelowGeo),false,'sub-threshold winter noon stays false over 1 hour');

 // Dusk-only window crosses downward without dawn, yet has a twilight cycle so fallback is disqualified.
 assert.equal(hasDawnCrossingInRange(0,3_600_000,ms=>-5-2*(ms/3_600_000)),false);
 assert.equal(hasTwilightCycleInRange(0,3_600_000,ms=>-5-2*(ms/3_600_000)),true);

 // Ordinary daylight starting right after Helsinki summer dawn (2027-06-30T23:17:00Z, next geometric dawn >24h away):
 // hasDawnCrossingInDay is false, yet hasTwilightCycleInRange is true so ordinary daylight is never misclassified as polar.
 const helsinki={latitude:60.1699,longitude:24.9384};
 const helsinkiGeo=ms=>getGeometricSunAltitude(new Date(ms),helsinki);
 const afterHelsinkiDawn=Date.parse('2027-06-30T23:17:00Z');
 assert.equal(hasDawnCrossingInDay(afterHelsinkiDawn,helsinkiGeo),false,'next Helsinki dawn is more than 24h away');
 assert.equal(hasTwilightCycleInRange(afterHelsinkiDawn,afterHelsinkiDawn+24*3_600_000,helsinkiGeo),true,'ordinary daylight after dawn is not misclassified as polar');

 // Transitional Arctic day (80N, 2026-02-04 11:30:24Z): dawn is 24h02m away, so after 6h exposure the forward 24h window contains dawn.
 const arctic={latitude:80,longitude:0};
 const arcticGeo=ms=>getGeometricSunAltitude(new Date(ms),arctic);
 const tTrans=Date.parse('2026-02-04T11:30:24Z');
 assert.equal(hasTwilightCycleInRange(tTrans+6*3_600_000,tTrans+30*3_600_000,arcticGeo),true,'forward 24h window after 6h catches upcoming Arctic dawn');
 const transTracker=createTrailDawnTracker();
 for(let h=0;h<6;h++)assert.equal(advanceTrailDawnTracker(transTracker,tTrans+h*3_600_000,tTrans+(h+1)*3_600_000,arcticGeo),false,'transitional polar day does not prematurely trigger fallback at 6h');

 // Entering continuous polar night after the season's final dusk (80N, 2026-11-05 12:00Z):
 // hour 1 crosses dusk (resets polar exposure), then 6 continuous dark hours unlock via fallback cleanly.
 const tFinalDusk=Date.parse('2026-11-05T12:00:00Z');
 const polarEntryTracker=createTrailDawnTracker();
 assert.equal(advanceTrailDawnTracker(polarEntryTracker,tFinalDusk,tFinalDusk+3_600_000,arcticGeo),false,'final dusk does not unlock');
 assert.equal(polarEntryTracker.polarExposureMs,0,'dusk resets polar exposure');
 for(let h=1;h<6;h++)assert.equal(advanceTrailDawnTracker(polarEntryTracker,tFinalDusk+h*3_600_000,tFinalDusk+(h+1)*3_600_000,arcticGeo),false,'5 hours past dusk still below 6h fallback');
 assert.equal(advanceTrailDawnTracker(polarEntryTracker,tFinalDusk+6*3_600_000,tFinalDusk+7*3_600_000,arcticGeo),true,'6 continuous hours in polar night past final dusk unlocks fallback');

 // Mixed-mode accumulation (3h animated steps + 3h static 1h steps) unlocks mid-winter polar night cleanly.
 const polarNight=Date.parse('2026-12-21T12:00:00Z');
 const polarDay=Date.parse('2026-06-21T12:00:00Z');
 assert.equal(hasTwilightCycleInRange(polarNight,polarNight+24*3_600_000,arcticGeo),false,'mid-winter polar night enables fallback');
 assert.equal(hasTwilightCycleInRange(polarDay,polarDay+24*3_600_000,arcticGeo),false,'mid-summer polar day enables fallback');
 const mixedTracker=createTrailDawnTracker();
 for(let m=0;m<180;m+=10)assert.equal(advanceTrailDawnTracker(mixedTracker,polarNight+m*60_000,polarNight+(m+10)*60_000,arcticGeo),false);
 assert.equal(advanceTrailDawnTracker(mixedTracker,polarNight+3*3_600_000,polarNight+4*3_600_000,arcticGeo),false);
 assert.equal(advanceTrailDawnTracker(mixedTracker,polarNight+4*3_600_000,polarNight+5*3_600_000,arcticGeo),false);
 assert.equal(advanceTrailDawnTracker(mixedTracker,polarNight+5*3_600_000,polarNight+6*3_600_000,arcticGeo),true,'mixed-mode 6h unlocks polar night');
 assert.equal(hasDawnCrossingInDay(startMs,()=>-20),false);
 assert.equal(hasDawnCrossingInDay(startMs,()=>20),false);
});
test('southern celestial pole trail view checks actual viewport projection of the southern celestial pole',()=>{
 const southCam=(az,alt)=>createLookUpCamera(390,709,{azimuth:az,altitude:alt});
 assert.equal(isSouthPoleTrailView(-33.8,southCam(180,30)),true,'pole centered in viewport');
 assert.equal(isSouthPoleTrailView(-89,southCam(180,89)),true,'near-polar zenith view still captures pole');
 assert.equal(isSouthPoleTrailView(-25.2,southCam(135,20)),false,'pole off-screen to the right does not qualify');
 assert.equal(isSouthPoleTrailView(-33.8,southCam(180,80)),false,'pole below viewport does not qualify');
 assert.equal(isSouthPoleTrailView(31.3,southCam(180,30)),false,'northern hemisphere does not qualify via southern pole');
 assert.equal(isSouthPoleTrailView(-33.8,null),false);
});
test('observation directions use narrow cardinal sectors below eighty degrees altitude',()=>{
 for(const [azimuth,facing] of [[0,'north'],[90,'east'],[180,'south'],[270,'west']]){
  for(const offset of [-22.5,0,22.5])assert.equal(observationFacing({azimuth:azimuth+offset,altitude:20}),facing);
  for(const offset of [-22.501,22.501])assert.equal(observationFacing({azimuth:azimuth+offset,altitude:20}),null);
  assert.equal(observationFacing({azimuth,altitude:79.999}),facing);
  for(const altitude of [80,90])assert.equal(observationFacing({azimuth,altitude}),null);
 }
 assert.equal(observationFacing({azimuth:359,altitude:0}),'north');
 for(const azimuth of [45,135,225,315])assert.equal(observationFacing({azimuth,altitude:20}),null);
});
test('looks accumulate while the fire burns without changing roasting or requiring a bite',()=>{
 assert.equal(campfireReducer(INITIAL_CAMPFIRE,{type:'look',facing:'north'}),INITIAL_CAMPFIRE);
 let s=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 s=campfireReducer(s,{type:'enter'});s=campfireReducer(s,{type:'roast',roll:.95});
 const outcome=s.outcome,round=s.round,timings=s.timings;
 for(const facing of ['north','east','south','west']){
  s=campfireReducer(s,{type:'look',facing});
  assert.equal(campfireReducer(s,{type:'look',facing}),s);
 }
 assert.equal(s.eaten,0);assert.equal(s.completion,null);assert.equal(s.phase,'roasting');
 assert.equal(s.outcome,outcome);assert.equal(s.round,round);assert.equal(s.timings,timings);
 assert.deepEqual(evaluateAchievements({type:'look',directions:s.directions},[]),[fourSkies]);
});
test('outcome stays fixed for the lifecycle; repeated roast, eat and confirm actions do not duplicate',()=>{
 let s=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});s=campfireReducer(s,{type:'enter'});s=campfireReducer(s,{type:'roast',roll:.95});assert.equal(s.outcome,'fireball');assert.equal(campfireReducer(s,{type:'roast',roll:.4}),s);
 s=campfireReducer(s,{type:'ready'});assert.equal(s.eaten,0);s=campfireReducer(s,{type:'eat',origin:{x:700,y:650}});assert.equal(campfireReducer(s,{type:'eat'}),s);
 s=campfireReducer(s,{type:'confirm'});assert.equal(s.eaten,1);assert.deepEqual(s.directions,[]);assert.deepEqual(s.completion,{type:'marshmallow',eaten:1,outcome:'fireball',origin:{x:700,y:650}});assert.equal(campfireReducer(s,{type:'confirm'}),s);
});
test('extinguishing cancels every unfinished phase, retaining visit count and pity state',()=>{
 for(const phase of ['entering','roasting','ready','eating']){const s=campfireReducer({...INITIAL_CAMPFIRE,fireOn:true,phase,eaten:39,fireballPityTarget:8,directions:['west','north'],outcome:'fireball'},{type:'toggle'});assert.equal(s.eaten,39);assert.equal(s.fireballPityTarget,8);assert.equal(s.outcome,'normal');assert.deepEqual(s.directions,[]);assert.equal(s.completion,null);assert.equal(campfireReducer(s,{type:'confirm'}),s)}
});
test('counts continue across ignitions; four directions never combine across separate fires',()=>{
 let s=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(const facing of ['south','west']){s=campfireReducer(s,{type:'look',facing});s=campfireReducer(s,{type:'enter'});s=confirm(s)}
 s=campfireReducer(s,{type:'toggle'});s=campfireReducer(s,{type:'toggle'});
 for(const facing of ['north','east']){s=campfireReducer(s,{type:'look',facing});s=campfireReducer(s,{type:'enter'});s=confirm(s)}
 assert.equal(s.eaten,4);assert.deepEqual(s.directions,['north','east']);assert.deepEqual(evaluateAchievements({type:'look',directions:s.directions},[]),[]);
});
test('a full visit with sky exploration reaches all fifteen discoveries, once each',()=>{
 let s=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});s=campfireReducer(s,{type:'enter'});const unlocked=[];
 for(let n=1;n<=120;n++){s=confirm(s,n===5?.85:n===6?.95:.4,{wishUnlocked:unlocked.includes(wish)});assert.equal(s.eaten,n);unlocked.push(...evaluateAchievements({...s.completion,meteorReleased:true},unlocked));assert.equal(campfireReducer(s,{type:'confirm'}),s);s=campfireReducer(s,{type:'look',facing:['south','west','north','east'][Math.min(n-1,3)]});unlocked.push(...evaluateAchievements({type:'look',directions:s.directions},unlocked));s=campfireReducer(s,{type:'enter'})}
 unlocked.push(...evaluateAchievements({type:'polaris',found:true},unlocked));
 unlocked.push(...evaluateAchievements({type:'dawn',reachedDawn:true},unlocked));
 unlocked.push(...evaluateAchievements({type:'constellations',constellationCount:3},unlocked));
 assert.equal(new Set(unlocked).size,15);assert.equal(unlocked.length,15);
});
test('smooth cooking curve is continuous, strictly decreasing and approaches 800ms',()=>{
 assert.equal(roastTimings(0).total,2400);let previous=2400;
 for(let count=.1;count<=500;count+=.1){const t=roastTimings(count);assert.ok(t.total<previous&&t.total>800);assert.ok(Math.abs(t.wait+t.enter+t.roast-t.total)<1e-9);previous=t.total}
 assert.ok(roastTimings(100).total<830);assert.ok(Math.abs(roastTimings(1000).total-800)<1e-9);
});
test('rare fireballs have independent 3–10x brightness and durations strictly above one second',()=>{
 for(const roll of [0,.1,.5,.99,1]){const f=createMarshmallowMeteor(1,'fireball',{x:720,y:700},1440,755,()=>roll);assert.ok(f.brightnessGain>=3&&f.brightnessGain<=10);assert.ok(f.durationMs>1000&&f.durationMs<=2000);assert.deepEqual(meteorPosition(f,0),f.origin);assert.deepEqual(meteorPosition(f,1),f.end)}
});
test('both starlight kinds release from the captured surface point; normal and burnt do not',()=>{
 for(const kind of ['starlit','fireball']){const f=createMarshmallowMeteor(1,kind,{x:213,y:662},390,709,()=>.5);assert.deepEqual(meteorFrame(f,0,false).head,f.origin);assert.ok(meteorFrame(f,f.durationMs*.5,false).head.y<f.origin.y);assert.ok(f.end.x>=24&&f.end.x<=366);assert.equal(meteorFrame(f,f.durationMs,false).opacity,0)}
 for(const kind of ['normal','burnt'])assert.equal(createMarshmallowMeteor(1,kind,{x:213,y:662},390,709),null);
 assert.equal(createMarshmallowMeteor(1,'fireball',null,390,709),null);
});
test('stroke energy scales with the requested gain, without clamping away the bright end',()=>{
 for(const dark of [true,false])for(const gain of [1.5,2.8,3,6.5,10]){const p=meteorPhotometry(gain,gain>=3,dark);const baseline=(dark?BACKGROUND_METEOR.dark:BACKGROUND_METEOR.light).opacity*BACKGROUND_METEOR.tipAlpha*BACKGROUND_METEOR.referenceWidth;assert.ok(Math.abs((p.coreWidth*p.coreAlpha+p.plumeWidth*p.plumeAlpha+p.haloWidth*p.haloAlpha)/baseline-gain)<1e-9);assert.ok(p.coreAlpha<=1&&p.plumeAlpha<=1&&p.haloAlpha<=1)}
});
test('reduced motion replaces flight with a local short trail and preserves the acknowledgement',()=>{
 const f=createMarshmallowMeteor(1,'fireball',{x:213,y:662},390,709,()=>.5);for(const t of [0,300,1000])assert.deepEqual(meteorFrame(f,t,true).head,f.origin);assert.equal(meteorFrame(f,f.durationMs,true).opacity,0);
});
test('existing records retain known discoveries and drop the removed fifty/burnt entries',()=>{
 const parsed=parseAchievementRecord({version:1,unlocked:{'cosmic-roaster':'2026-01-15T13:00:00Z','halfway-to-the-end-of-the-universe':'2026-01-15T14:00:00Z','a-little-too-close-to-the-sun':'2026-01-15T15:00:00Z'},recentId:'a-little-too-close-to-the-sun'});assert.deepEqual(parsed,{version:1,unlocked:{'cosmic-roaster':'2026-01-15T13:00:00Z'},recentId:'cosmic-roaster'});
});
test('the existing four-skies discovery keeps its timestamp and is not awarded again',()=>{
 const timestamp='2026-01-15T13:00:00Z';
 const record=parseAchievementRecord({version:1,unlocked:{[fourSkies]:timestamp},recentId:fourSkies});
 assert.deepEqual(record,{version:1,unlocked:{[fourSkies]:timestamp},recentId:fourSkies});
 useAchievementStore.setState({record,hydrated:true,notices:[]});
 assert.deepEqual(useAchievementStore.getState().discover({type:'look',directions:['north','east','south','west']}),[]);
 assert.equal(useAchievementStore.getState().record,record);
});
test('four settled views create one permanent discovery without a marshmallow event',()=>{
 useAchievementStore.setState({record:emptyAchievementRecord(),hydrated:true,notices:[]});
 assert.deepEqual(useAchievementStore.getState().discover({type:'look',directions:['north','east','south']}),[]);
 const looked={type:'look',directions:['north','east','south','west']};
 assert.deepEqual(useAchievementStore.getState().discover(looked),[fourSkies]);
 const record=useAchievementStore.getState().record;
 assert.equal(record.version,1);assert.equal(record.recentId,fourSkies);
 assert.ok(Number.isFinite(Date.parse(record.unlocked[fourSkies])));
 assert.deepEqual(useAchievementStore.getState().discover(looked),[]);
 assert.equal(useAchievementStore.getState().record,record);
});
test('shared notice queue deduplicates, prepends priority items, and clears burnt messages safely',()=>{
 useAchievementStore.setState({record:emptyAchievementRecord(),hydrated:true,notices:[]});
 const store=useAchievementStore.getState();
 store.enqueueNotices([{key:'burnt-1',type:'burnt'},{key:taste,type:'achievement',id:taste}]);
 store.enqueueNotices([{key:taste,type:'achievement',id:taste}]);
 assert.deepEqual(useAchievementStore.getState().notices.map(n=>n.key),['burnt-1',taste]);
 store.enqueueNotices([{key:polaris,type:'achievement',id:polaris}],true);
 assert.deepEqual(useAchievementStore.getState().notices.map(n=>n.key),[polaris,'burnt-1',taste]);
 store.clearNonAchievementNotices();
 assert.deepEqual(useAchievementStore.getState().notices.map(n=>n.key),[polaris,taste]);
 store.dismissNotice(polaris);
 assert.deepEqual(useAchievementStore.getState().notices.map(n=>n.key),[taste]);

 // Quiet-40 selection skips burnt and deferred campfire notices, surfaces any sky achievement behind them, and resumes FIFO at 41.
 const queued=[{key:'burnt-41',type:'burnt'},{key:taste,type:'achievement',id:taste},{key:dawn,type:'achievement',id:dawn}];
 assert.deepEqual(selectActiveAchievementNotice(queued,40),{notice:queued[2],quiet:false});
 assert.deepEqual(selectActiveAchievementNotice(queued.slice(0,2),40),{notice:undefined,quiet:true});
 assert.deepEqual(selectActiveAchievementNotice(queued.slice(1,2),41),{notice:queued[1],quiet:false});
});
test('malformed, old and blocked storage remains usable; valid records round-trip',()=>{
 const deny=()=>{throw Error('disabled')};assert.deepEqual(loadAchievementRecord(deny),emptyAchievementRecord());assert.equal(saveAchievementRecord(emptyAchievementRecord(),deny),false);
 for(const value of ['{','null','[]','{"version":0}'])assert.deepEqual(loadAchievementRecord(()=>({getItem:()=>value})),emptyAchievementRecord());
 let saved;const provider=()=>({getItem:()=>saved,setItem:(key,value)=>{assert.equal(key,ACHIEVEMENT_STORAGE_KEY);saved=value}});assert.equal(saveAchievementRecord(emptyAchievementRecord(),provider),true);assert.deepEqual(loadAchievementRecord(provider),emptyAchievementRecord());
});
test('permanent discoveries award once; the rare wish is selected when its Taste unlocks together',()=>{
 useAchievementStore.setState({record:emptyAchievementRecord(),hydrated:true,notices:[]});assert.deepEqual(useAchievementStore.getState().discover(event(1,'fireball',true)),[wish,taste]);const record=useAchievementStore.getState().record;assert.equal(record.recentId,wish);assert.deepEqual(useAchievementStore.getState().discover(event(2,'fireball',true)),[]);assert.equal(useAchievementStore.getState().record,record);
});
test('early starlight guarantee ensures a starlit marshmallow by the third bite without overriding fireballs',()=>{
 // First two normal → third is guaranteed starlit even on a normal roll.
 let s=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(let i=0;i<2;i++){s=campfireReducer(s,{type:'enter'});s=confirm(s,.2,{wishUnlocked:true});assert.equal(s.completion.outcome,'normal');assert.equal(s.starlightSeen,false);}
 s=campfireReducer(s,{type:'enter'});s=campfireReducer(s,{type:'roast',roll:.2,wishUnlocked:true});assert.equal(s.outcome,'starlit');
 s=campfireReducer(s,{type:'ready'});s=campfireReducer(s,{type:'eat'});s=campfireReducer(s,{type:'confirm'});assert.equal(s.starlightSeen,true);
 // Fourth marshmallow returns to normal sampling once starlight has been seen.
 s=campfireReducer(s,{type:'enter'});s=campfireReducer(s,{type:'roast',roll:.2,wishUnlocked:true});assert.equal(s.outcome,'normal');

 // Early starlight on the first bite satisfies the guarantee; third stays normal.
 let early=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 early=campfireReducer(early,{type:'enter'});early=confirm(early,.85,{wishUnlocked:true});assert.equal(early.starlightSeen,true);
 early=campfireReducer(early,{type:'enter'});early=confirm(early,.2,{wishUnlocked:true});
 early=campfireReducer(early,{type:'enter'});early=campfireReducer(early,{type:'roast',roll:.2,wishUnlocked:true});assert.equal(early.outcome,'normal');

 // A natural 3% fireball roll on the third bite is preserved.
 let rare=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(let i=0;i<2;i++){rare=campfireReducer(rare,{type:'enter'});rare=confirm(rare,.2,{wishUnlocked:true});}
 rare=campfireReducer(rare,{type:'enter'});rare=campfireReducer(rare,{type:'roast',roll:.95,wishUnlocked:true});assert.equal(rare.outcome,'fireball');

 // Extinguishing and re-lighting retains starlightSeen; a cancelled meteor (starlight-missed) re-arms guarantee.
 let missed=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(let i=0;i<2;i++){missed=campfireReducer(missed,{type:'enter'});missed=confirm(missed,.2,{wishUnlocked:true});}
 missed=campfireReducer(missed,{type:'toggle'});missed=campfireReducer(missed,{type:'toggle'});
 assert.equal(missed.eaten,2);assert.equal(missed.starlightSeen,false);
 missed=campfireReducer(missed,{type:'enter'});missed=confirm(missed,.2,{wishUnlocked:true});assert.equal(missed.completion.outcome,'starlit');
 missed=campfireReducer(missed,{type:'starlight-missed'});assert.equal(missed.starlightSeen,false);
 missed=campfireReducer(missed,{type:'enter'});missed=campfireReducer(missed,{type:'roast',roll:.2,wishUnlocked:true});assert.equal(missed.outcome,'starlit');
});
test('first-10 fireball pity guarantees three distinct achievements for first-time visitors and restores 3% rarity once unlocked',()=>{
 assert.equal(sampleFireballPityTarget(0),6);
 assert.equal(sampleFireballPityTarget(.34),7);
 assert.equal(sampleFireballPityTarget(.99),8);

 // Verify each target in {6, 7, 8} yields exactly 3 distinct achievements in the first 10 normal rolls.
 for(const [pityRoll,expectedBite] of [[.1,6],[.5,7],[.9,8]]){
  let s=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
  const unlocked=[];
  let fireballBite=null;
  for(let n=1;n<=10;n++){
   s=campfireReducer(s,{type:'enter'});
   s=confirm(s,.2,{pityRoll,wishUnlocked:unlocked.includes(wish)});
   if(s.completion.outcome==='fireball')fireballBite=n;
   unlocked.push(...evaluateAchievements({...s.completion,meteorReleased:true},unlocked));
  }
  assert.equal(fireballBite,expectedBite);
  assert.deepEqual(unlocked,[taste,wish,'cosmic-roaster']);
 }

 // Missed fireball retries on the next eligible bite (e.g. 8 missed → 9 retries; 9 missed → 10 stays normal, 11 retries).
 let retry=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(let n=1;n<=7;n++){retry=campfireReducer(retry,{type:'enter'});retry=confirm(retry,.2,{pityRoll:.9,wishUnlocked:false});}
 retry=campfireReducer(retry,{type:'enter'});retry=confirm(retry,.2,{pityRoll:.9,wishUnlocked:false});
 assert.equal(retry.completion.outcome,'fireball');
 retry=campfireReducer(retry,{type:'fireball-missed'});
 retry=campfireReducer(retry,{type:'enter'});retry=confirm(retry,.2,{pityRoll:.9,wishUnlocked:false});
 assert.equal(retry.completion.outcome,'fireball');
 retry=campfireReducer(retry,{type:'fireball-missed'});
 retry=campfireReducer(retry,{type:'enter'});retry=confirm(retry,.2,{pityRoll:.9,wishUnlocked:false});
 assert.equal(retry.completion.outcome,'normal','tenth bite remains protected milestone');
 retry=campfireReducer(retry,{type:'enter'});retry=campfireReducer(retry,{type:'roast',roll:.2,pityRoll:.9,wishUnlocked:false});
 assert.equal(retry.outcome,'fireball','retries on first eligible bite after milestone');

 // Early cancelled natural fireball (before pity target 8) retries immediately on the very next eligible bite.
 let earlyMissed=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(let n=1;n<=4;n++){earlyMissed=campfireReducer(earlyMissed,{type:'enter'});earlyMissed=confirm(earlyMissed,.2,{pityRoll:.9,wishUnlocked:false});}
 earlyMissed=campfireReducer(earlyMissed,{type:'enter'});earlyMissed=confirm(earlyMissed,.95,{pityRoll:.9,wishUnlocked:false});
 assert.equal(earlyMissed.completion.outcome,'fireball');
 earlyMissed=campfireReducer(earlyMissed,{type:'fireball-missed'});
 earlyMissed=campfireReducer(earlyMissed,{type:'enter'});earlyMissed=campfireReducer(earlyMissed,{type:'roast',roll:.2,pityRoll:.9,wishUnlocked:false});
 assert.equal(earlyMissed.outcome,'fireball','early cancelled natural fireball retries on the immediate next bite');

 // Returning visitors with Wish already unlocked get pure 3% sampling on bites 6-8.
 let returning=campfireReducer(INITIAL_CAMPFIRE,{type:'toggle'});
 for(let n=1;n<=10;n++){
  returning=campfireReducer(returning,{type:'enter'});
  returning=confirm(returning,.2,{pityRoll:.1,wishUnlocked:true});
  assert.notEqual(returning.completion.outcome,'fireball');
 }
});
