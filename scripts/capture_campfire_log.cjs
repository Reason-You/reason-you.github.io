async page => {
  const browser=page.context().browser(),base=await page.evaluate(()=>location.origin);
  const capture=await page.evaluate(()=>new URLSearchParams(location.search).get('screenshots')==='1');
  const directory='.cache/campfire-log';
  const discoveryIds=['a-taste-of-the-stars','make-a-wish-at-the-marshmallowids','four-skies-one-campfire','the-star-that-stayed','until-the-stars-fade','drawing-in-starlight'];
  const discoveryNames=['A Taste of the Stars','Make a Wish at the Marshmallowids','Four Skies, One Campfire','The Star That Stayed','Until the Stars Fade','Drawing in Starlight'];
  const quantityIds=['cosmic-roaster','still-hungry','phd-in-marshmallows','the-answer-was-marshmallows','64-bit-sugar-rush','three-quarters-still-here','88-constellations-one-campfire','just-one-more','at-the-end-of-the-universe'];
  const quantityNames=['Cosmic Roaster','Still Hungry?','Ph.D. in Marshmallows','The Answer Was Marshmallows','64-bit Sugar Rush','Three Quarters. Still Here?','88 Constellations, One Campfire','Just One More.','At the End of the Universe'];
  const ids=[...discoveryIds,...quantityIds];
  const names=[...discoveryNames,...quantityNames];
  const campfireIds=['a-taste-of-the-stars','make-a-wish-at-the-marshmallowids','four-skies-one-campfire',...quantityIds];
  const milestones=[10,20,30,42,64,75,88,99,100],key='stars-above-achievements-v1';
  const report={checks:[],failures:[],errors:[],captures:[]};
  const assert=(v,m)=>{if(!v)throw new Error(m)};
  const ready=p=>p.waitForFunction(()=>window.__sky?.rendered&&window.__sky.lightPollution.source==='viirs');
  const shot=async(p,name)=>{if(capture){const path=`${directory}/${name}.png`;await p.screenshot({path,scale:'css',animations:'disabled'});report.captures.push(path)}};
  const setup=async({width=1440,theme='dark',record=null,clock=false,deny=false}={})=>{
    const context=await browser.newContext({viewport:{width,height:width<640?844:900},deviceScaleFactor:2,isMobile:width<640,hasTouch:width<640,reducedMotion:'reduce',timezoneId:'Asia/Shanghai'});
    await context.addInitScript(({theme,record,key,deny})=>{
      localStorage.setItem('theme-storage',JSON.stringify({state:{theme},version:0}));
      if(record!==null)localStorage.setItem(key,typeof record==='string'?record:JSON.stringify(record));
      window.__roastRoll=.4;Math.random=()=>window.__roastRoll;
      if(deny){Storage.prototype.getItem=function(){throw new Error('Storage disabled')};Storage.prototype.setItem=function(){throw new Error('Storage disabled')};}
    },{theme,record,key,deny});
    const p=await context.newPage();p.on('pageerror',e=>report.errors.push(e.message));p.on('console',m=>{if(m.type()==='error')report.errors.push(m.text())});
    if(clock)await p.clock.install({time:new Date('2026-01-15T13:00:00Z')});
    await p.goto(`${base}/stars-above/?skyUtc=2026-01-15T13:00:00Z&skydebug=1`);await ready(p);await p.evaluate(()=>document.fonts.ready);
    if(clock)await p.clock.runFor(1300);else await p.waitForTimeout(1100);
    return {p,context};
  };
  const check=async(name,options,task)=>{
    let context;
    try{const setupResult=await setup(options);context=setupResult.context;report.checks.push({name,result:await task(setupResult.p,context)})}
    catch(e){report.failures.push({name,error:String(e)})}finally{await context?.close()}
  };
  const seed=n=>({version:1,unlocked:Object.fromEntries(ids.slice(0,n).map(id=>[id,'2026-01-15T13:00:00.000Z'])),recentId:n?ids[n-1]:null});
  const phase=async(p,selector)=>{await p.waitForSelector(`.campfire-marshmallow.m-${selector}`)};
  const count=async(p,n)=>{await p.waitForFunction(n=>document.querySelector('.campfire-count')?.textContent===`${n===1?'Marshmallow':'Marshmallows'} ${n}`,n)};
  const next=async p=>{
    for(let i=0;i<12;i++){
      const state=await p.evaluate(()=>document.querySelector('.campfire-marshmallow')?.className.match(/m-(idle|entering|roasting|ready|eating|retreat)/)?.[1]??'idle');
      if(state==='ready')return;
      await p.clock.runFor(state==='roasting'?710:state==='entering'?210:510);
    }
    throw new Error('marshmallow did not reach ready');
  };
  const light=async p=>{await p.locator('.campfire-toggle').click();await next(p)};
  const bite=async(p,n)=>{await p.evaluate(()=>{window.__beforeBiteSky=window.__sky});await p.getByRole('button',{name:'Eat roasted marshmallow',exact:true}).click();await phase(p,'eating');await p.clock.runFor(270);await count(p,n);assert(await p.evaluate(()=>window.__beforeBiteSky===window.__sky),'confirmed bite and discovery do not redraw sky')};

  for(const width of [1440,390])for(const theme of ['dark','light']){
    await check(`${width}px ${theme}: first log, fifteen hidden slots with clickable hints, close/focus/layout`,{width,theme},async p=>{
      await p.evaluate(()=>{window.__baselineSky=window.__sky;const canvas=document.querySelector('.look-up-stars');window.__baselineCanvas=[canvas.width,canvas.height];});
      const trigger=p.getByRole('button',{name:'Achievements',exact:true});assert(await trigger.isVisible(),'entry always visible');
      await trigger.click();const log=p.getByRole('dialog',{name:'Campfire Log'});await log.waitFor();
      assert((await log.innerText()).includes('0 / 15 discovered'),'zero discoveries');assert(await log.locator('li').count()===15,'fifteen slots');
      assert((await log.locator('li').allTextContents()).every(t=>t==='???'),'locked text only');assert(await log.locator('.campfire-discovery').count()===0,'locked slots have no unlocked buttons');assert(await log.locator('.campfire-discovery-locked').count()===15,'all fifteen locked slots are interactive hint buttons');assert(await log.locator('.achievement-icon').count()===0,'locked slots do not expose icons');
      for(const name of names)assert(!(await log.innerText()).includes(name),'hidden name not exposed');
      assert(await p.getByRole('button',{name:'Close Campfire Log'}).evaluate(el=>el===document.activeElement),'opening moves keyboard focus');
      await log.locator('.campfire-discovery-locked').nth(3).click();
      const hintText=await log.locator('.campfire-log-selection').innerText();
      assert(hintText.includes('HINT')&&hintText.includes('Polaris')&&!hintText.includes('The Star That Stayed'),'clicking locked slot reveals hint without spoiling name');
      const geometry=await log.evaluate(el=>({box:el.getBoundingClientRect().toJSON(),width:innerWidth,height:innerHeight,sky:document.querySelector('.look-up-sky').getBoundingClientRect().toJSON(),canvas:[document.querySelector('.look-up-stars').width,document.querySelector('.look-up-stars').height],sameSky:window.__sky===window.__baselineSky,overflow:document.documentElement.scrollWidth>innerWidth}));
      assert(geometry.box.width<=390&&geometry.box.right<=width&&geometry.box.height<=geometry.sky.height*.7+1&&!geometry.overflow,'popup geometry');assert(geometry.sameSky&&JSON.stringify(geometry.canvas)===JSON.stringify(await p.evaluate(()=>window.__baselineCanvas)),'opening does not redraw/resize sky');
      await shot(p,`log-${width}-${theme}-empty`);
      await p.keyboard.press('Escape');await log.waitFor({state:'detached'});assert(await trigger.evaluate(el=>el===document.activeElement),'Escape focus return');
      await trigger.click();await log.waitFor();await p.locator('.look-up-sky').click({position:{x:4,y:300}});await log.waitFor({state:'detached'});
      await trigger.click();await log.waitFor();await trigger.click();await log.waitFor({state:'detached'});
      await trigger.click();await log.waitFor();await p.getByRole('button',{name:'Close Campfire Log'}).click();await log.waitFor({state:'detached'});return geometry;
    });
  }
  for(const width of [1440,390]){
    await check(`${width}px: three discoveries, selection, full names, scroll isolation`,{width,record:seed(3)},async p=>{
      await p.getByRole('button',{name:'Achievements',exact:true}).click();const log=p.getByRole('dialog',{name:'Campfire Log'});await log.waitFor();
      assert((await log.innerText()).includes('3 / 15 discovered'),'three restored');assert((await log.locator('.campfire-log-selection').innerText()).includes(names[2]),'most recent selected');
      assert(await log.locator('.campfire-discovery-locked').count()===12,'remaining questions');assert(await log.locator('.campfire-discovery .achievement-icon').count()===3,'each unlocked achievement has its own icon');
      const fonts=await log.evaluate(el=>({body:getComputedStyle(document.body).fontFamily,panel:getComputedStyle(el).fontFamily,title:getComputedStyle(el.querySelector('h2')).fontFamily,selected:getComputedStyle(el.querySelector('h3')).fontFamily}));assert(fonts.body===fonts.panel&&fonts.body===fonts.title&&fonts.body===fonts.selected,'main-site interface font');await shot(p,`log-${width}-three-discoveries`);
      await log.getByRole('button',{name:new RegExp(names[0])}).click();assert((await log.locator('.campfire-log-selection').innerText()).includes(names[0]),'select another record');
      await log.getByRole('button',{name:new RegExp(names[2])}).click();await shot(p,`log-${width}-selected-third`);
      await log.getByRole('button',{name:new RegExp(names[0])}).focus();await p.keyboard.press('Tab');await p.keyboard.press('Enter');
      assert((await log.locator('.campfire-log-selection').innerText()).includes(names[1]),'keyboard list selection');
      assert(await p.evaluate(()=>!document.querySelector('.campfire-decoration').dataset.fireOn.includes('true')),'log clicks do not light fire');return true;
    });
    await check(`${width}px: selected 42 and long discovery with internally scrolling list`,{width,record:seed(15)},async p=>{
      await p.getByRole('button',{name:'Achievements',exact:true}).click();const log=p.getByRole('dialog',{name:'Campfire Log'});await log.waitFor();
      assert((await log.innerText()).includes('15 / 15 discovered'),'all restored');
      await log.getByRole('button',{name:/The Answer Was Marshmallows/}).click();await shot(p,`log-${width}-selected-42`);
      await log.getByRole('button',{name:/Make a Wish at the Marshmallowids/}).click();await shot(p,`log-${width}-long-name`);
      const scroll=await log.locator('.campfire-discoveries').evaluate(el=>{const before=scrollY;el.scrollTop=el.scrollHeight;return {inner:el.scrollTop,outer:scrollY-before,overflow:el.scrollHeight>el.clientHeight}});
      assert(scroll.overflow&&scroll.inner>0&&scroll.outer===0,'only list scrolls');await shot(p,`log-${width}-scrolled`);
      assert((await log.locator('.campfire-discovery').allTextContents()).every((t,i)=>t.includes(names[i])),'all names intact');return scroll;
    });
  }
  const turnTo=async(p,target,dwell=true)=>{
    for(let i=0;i<4;i++){
      if(await p.evaluate(()=>window.__sky.facing)===target)break;
      await p.locator('.sky-direction-trigger').click();
      await p.clock.runFor(50);
    }
    await p.waitForFunction(f=>window.__sky.facing===f,target);
    if(dwell)await p.clock.runFor(750);
  };
  await check('count survives relighting; direction progress restarts; refresh resets only the visit tally', {clock:true}, async p=>{
    await light(p);await p.clock.runFor(750);await bite(p,1);await next(p);
    // Fire 1 observes north + east only, then returns quickly past south/west without dwelling.
    await turnTo(p,'east',true);await turnTo(p,'north',false);await bite(p,2);
    assert(await p.evaluate(key=>!JSON.parse(localStorage.getItem(key)||'null')?.unlocked['four-skies-one-campfire'],key),'two directions on first fire do not unlock Four Skies');
    await p.locator('.campfire-toggle').click();await count(p,2);await p.clock.runFor(300);
    // Fire 2 turns south immediately on relight so north is not observed first, verifying Fire 1 directions did not carry over.
    await p.locator('.campfire-toggle').click();await turnTo(p,'south',true);await turnTo(p,'west',true);
    assert(await p.evaluate(key=>!JSON.parse(localStorage.getItem(key)||'null')?.unlocked['four-skies-one-campfire'],key),'directions from the previous fire do not combine with the new fire');
    await turnTo(p,'north',true);await next(p);await bite(p,3);await next(p);await turnTo(p,'east',true);await turnTo(p,'north',false);
    await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'null')?.unlocked['four-skies-one-campfire'],key);
    await p.locator('.campfire-toggle').click();await count(p,3);await p.reload();await ready(p);await p.clock.runFor(1200);
    assert(await p.locator('.campfire-count').count()===0,'refresh starts a new visit count');await p.getByRole('button',{name:'Achievements',exact:true}).click();assert((await p.getByRole('dialog').innerText()).includes('2 / 15 discovered'),'refresh keeps permanent discoveries');return true;
  });
  await check('120 confirmed bites, all twelve campfire discoveries, silent 40 for campfire notices, and sky discovery bypass', {clock:true},async(p)=>{
    await p.evaluate(()=>{window.__gameSky=window.__sky;window.__canvasDraws=0;const ctx=document.querySelector('.look-up-stars').getContext('2d');const clear=ctx.clearRect;ctx.clearRect=function(...args){window.__canvasDraws++;return clear.apply(this,args)}});
    await light(p);await p.clock.runFor(750);const milestonesSeen=[];
    for(let n=1;n<=120;n++){
      if(n===2){await turnTo(p,'east',true);await turnTo(p,'south',true);await turnTo(p,'north',false);}
      if(n===5||n===6)await p.evaluate(()=>window.__roastRoll=.4);
      if(n===40){
        await bite(p,40);
        // Bite 40 itself stays quiet for campfire notices, including a burnt marshmallow 41 while count remains 40.
        assert(await p.locator('.campfire-notification').count()===0,'fortieth bite silent');
        await p.evaluate(()=>window.__roastRoll=.99);
        await next(p);
        assert(await p.locator('.campfire-notification').count()===0,'burnt notice stays suppressed at count 40');
        await p.evaluate(()=>window.__roastRoll=.4);
        // Independent sky discovery earned at count 40 bypasses campfire silence immediately.
        await turnTo(p,'west',true);
        await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'null')?.unlocked['four-skies-one-campfire'],key);
        await p.waitForFunction(()=>document.querySelector('.campfire-notification')?.textContent.includes('Four Skies, One Campfire'));
        await p.clock.runFor(2800);
        await turnTo(p,'north',false);
        await shot(p,'campfire-forty-silent');
        await p.locator('.campfire-toggle').click();await count(p,40);await p.clock.runFor(300);await light(p);
        assert(await p.locator('.campfire-notification').count()===0,'fortieth tally stays quiet after relighting');
      }else await bite(p,n);
      if(milestones.includes(n)){
        const i=milestones.indexOf(n);await p.waitForFunction(({key,id})=>JSON.parse(localStorage.getItem(key)||'null')?.unlocked[id],{key,id:quantityIds[i]});
        await p.waitForFunction(name=>document.querySelector('.campfire-notification')?.textContent.includes(name),quantityNames[i]);milestonesSeen.push({count:n,name:quantityNames[i]});
        if(n===10){await p.clock.runFor(200);await shot(p,'campfire-unlocked-ten');}
      }
      if(n===4||n===5)await p.evaluate(n=>window.__roastRoll=n===4?.85:.95,n);
      if(n<120)await next(p);
    }
    const record=await p.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);assert(Object.keys(record.unlocked).length===12&&campfireIds.every(id=>record.unlocked[id]),'all twelve campfire discoveries earned through gameplay; no quantity discoveries above 100');
    await p.locator('.campfire-toggle').click();await count(p,120);assert(await p.evaluate(key=>Object.keys(JSON.parse(localStorage.getItem(key)).unlocked).length,key)===12,'extinguishing preserves achievements and the visit tally');
    await p.reload();await ready(p);await p.clock.runFor(1200);assert(await p.locator('.campfire-count').count()===0,'reload resets only the visit tally');await p.getByRole('button',{name:'Achievements',exact:true}).click();assert((await p.getByRole('dialog').innerText()).includes('12 / 15 discovered'),'reload retains permanent record');
    await p.keyboard.press('Escape');await p.locator('nav a').filter({hasText:/^Home$/}).last().click();await p.waitForURL(url=>url.pathname==='/');
    assert(await p.getByRole('button',{name:'Achievements',exact:true}).count()===0,'entry scoped to Stars Above');await p.locator('.marshmallow-link').click();await ready(p);
    await p.getByRole('button',{name:'Achievements',exact:true}).click();assert((await p.getByRole('dialog').innerText()).includes('12 / 15 discovered'),'return retains discoveries');
    return {milestonesSeen,record};
  });
  await check('burnt marshmallow stays edible, with no discovery slot or award', {clock:true},async p=>{
    await p.evaluate(()=>window.__roastRoll=.99);await light(p);assert(await p.locator('.campfire-marshmallow').getAttribute('data-outcome')==='burnt','burnt result');
    await p.waitForFunction(()=>document.querySelector('.campfire-notification')?.textContent.includes('A little too close to the Sun.'));await bite(p,1);
    assert(await p.evaluate(key=>localStorage.getItem(key)===null,key),'burnt does not award');await p.locator('.campfire-toggle').click();await count(p,1);return true;
  });
  await check('quantity and four-direction discoveries queue in priority order',{clock:true},async p=>{
    await light(p);await p.clock.runFor(750);
    for(let n=1;n<=10;n++){
      if(n===2){await turnTo(p,'east',true);await turnTo(p,'south',true);await turnTo(p,'north',false);}
      await bite(p,n);
      if(n===10)await turnTo(p,'west',true);
      if(n<10)await next(p);
    }
    assert((await p.locator('.campfire-notification-name').innerText())===quantityNames[0],'quantity first');
    await p.clock.runFor(2700);await p.waitForFunction(()=>document.querySelector('.campfire-notification-name')?.textContent==='Four Skies, One Campfire');return true;
  });
  for(const [label,options] of [['malformed storage',{record:'{bad json'}],['old version',{record:{version:0,unlocked:ids}}],['disabled storage',{deny:true,clock:true}]]){
    await check(label,options,async p=>{
      await p.getByRole('button',{name:'Achievements',exact:true}).click();assert((await p.getByRole('dialog').innerText()).includes('0 / 15 discovered'),'fresh usable log');await p.keyboard.press('Escape');
      if(options.deny){
        await light(p);for(let n=1;n<=10;n++){await bite(p,n);if(n<10)await next(p)}
        await p.locator('.campfire-toggle').click();await p.getByRole('button',{name:'Achievements',exact:true}).click();
        await p.waitForFunction(()=>document.querySelector('.campfire-log-total')?.textContent==='3 / 15 discovered');
        const dialogText=await p.getByRole('dialog').innerText();
        assert(dialogText.includes('Cosmic Roaster')&&dialogText.includes('A Taste of the Stars')&&dialogText.includes('Make a Wish at the Marshmallowids'),'unavailable storage retains all three first-10 in-memory discoveries');
      }else{await p.locator('.campfire-toggle').click();await p.waitForSelector('.campfire-marshmallow.m-ready');await p.getByRole('button',{name:'Eat roasted marshmallow',exact:true}).click();await count(p,1)}
      return true;
    });
  }
  report.ok=!report.failures.length&&!report.errors.length;return report;
}
