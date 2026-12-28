const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.GAME_TIME_TEST_URL || 'http://127.0.0.1:8767/';
const storageKey = 'game-time.household';
const pin = '753962';
const datetime = value => new Date(value);
const time = {
  start: datetime('2027-01-04T21:00:00Z'),
  allenEnd: datetime('2027-01-04T22:00:30Z'),
  ethanEnd: datetime('2027-01-04T22:45:15Z'),
  followingDay: datetime('2027-01-05T21:00:00Z'),
};
const mark = value => console.log('PASS ' + value);

(async () => {
  const screenshots = process.env.GAME_TIME_TEST_ARTIFACTS
    ? path.resolve(process.env.GAME_TIME_TEST_ARTIFACTS)
    : await fs.mkdtemp(path.join(os.tmpdir(), 'game-time-test-'));
  await fs.mkdir(screenshots, {recursive: true});
  const options = process.env.GAME_TIME_SINGLE_PROCESS === '1'
    ? {args: ['--single-process', '--no-zygote', '--disable-gpu']} : {};
  const browser = await chromium.launch(options);
  try {
    const context = await browser.newContext({viewport:{width:1280,height:950}, timezoneId:'Asia/Shanghai'});
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const state = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
    const button = name => page.getByRole('button',{name,exact:true});
    const text = name => page.getByText(name,{exact:true});
    const link = name => page.getByRole('link',{name,exact:true});
    const form = () => page.getByRole('dialog');
    async function confirm(name, field = 'Parent PIN', value = pin) {
      await form().getByLabel(field,{exact:true}).fill(value);
      await form().getByRole('button',{name,exact:true}).click();
    }

    await page.clock.setFixedTime(time.start);
    await page.goto(base);
    await text('Ready offline · saved on this device').waitFor();
    assert.equal(await page.locator('[data-clock], .hero').count(), 0);
    assert.equal(await page.locator('[aria-current="date"]').getAttribute('data-day'), '2027-01-04');
    assert.equal(await page.locator('[data-live="detail"]').first().innerText(), 'Closes at 7:00 PM');
    assert.equal(await button('START · Allen').isEnabled(), true);
    await page.screenshot({path:path.join(screenshots,'desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),390);
    await page.screenshot({path:path.join(screenshots,'mobile.png'),fullPage:true});
    await page.setViewportSize({width:1280,height:950});
    mark('Desktop and 390px mobile layout, US Eastern clock with device zone set to Shanghai');

    assert.equal(await button('Set PIN').count(),0);
    await link('Settings').click();
    await page.getByRole('heading',{name:'Parent PIN',exact:true}).waitFor();
    await button('Set PIN').click();
    await form().getByLabel('Create a six-digit PIN').fill(pin);
    await form().getByLabel('Confirm PIN').fill(pin);
    await form().getByRole('button',{name:'Set PIN',exact:true}).click();
    await text('Parent PIN set.').waitFor();
    await link('Today').click();
    await page.getByRole('button',{name:/Friday, January 8, 2027/}).click();
    await form().getByRole('radio',{name:'Holiday',exact:true}).check();
    await confirm('Save','Parent PIN','000001');
    await text('Incorrect parent PIN.').waitFor();
    assert.deepEqual((await state()).dayOverrides,{});
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await text('Day settings saved.').waitFor();
    assert.deepEqual((await state()).dayOverrides,{'2027-01-08':{kind:'holiday'}});
    await page.getByRole('button',{name:/Tuesday, January 5, 2027/}).click();
    await form().getByRole('radio',{name:'No Game Day',exact:true}).check();
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await text('Day settings saved.').waitFor();
    assert.equal(await page.getByText('Wednesday Available',{exact:true}).count(),2);

    await page.getByRole('button',{name:/Wednesday, January 6, 2027/}).click();
    await form().getByRole('radio',{name:'Custom Allowance',exact:true}).check();
    await form().getByLabel('Base minutes for each player').fill('55');
    await form().getByRole('button',{name:'Add 5 minutes'}).click();
    assert.match(await form().locator('output').innerText(),/^60 min · 4:00 PM to 7:00 PM$/);
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await text('Day settings saved.').waitFor();
    const daySettings = (await state()).dayOverrides;
    assert.deepEqual(daySettings['2027-01-05'],{kind:'closed'});
    assert.deepEqual(daySettings['2027-01-06'],{kind:'custom',minutes:60});
    mark('Protected date settings, No Game Day rollover, custom minute controls, and a future Holiday');

    await page.getByRole('button',{name:/Tuesday, January 5, 2027/}).click();
    await form().getByRole('radio',{name:'Use regular schedule',exact:true}).check();
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await text('Day settings saved.').waitFor();
    assert.equal((await state()).dayOverrides['2027-01-05'],undefined);

    await page.getByRole('button',{name:/Saturday, January 9, 2027/}).click();
    await form().getByRole('radio',{name:'No Game Day',exact:true}).check();
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await text('Day settings saved.').waitFor();

    await button('START · Allen').click();
    await button('END · Allen').waitFor();
    await button('START · Ethan').click();
    await button('END · Ethan').waitFor();
    assert.equal(Object.keys((await state()).active).length,2);

    const allenCard = page.locator('[data-player="allen"]');
    const expectAllenEnd = async value => {
      await allenCard.getByText('Expected End Time · ' + value,{exact:true}).waitFor();
    };
    await expectAllenEnd('5:30 PM');
    await link('History').click();
    await button('+ Add session').click();
    await form().getByLabel('Start',{exact:true}).fill('15:40:00');
    await form().getByLabel('End',{exact:true}).fill('15:52:00');
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await link('Today').click();
    await expectAllenEnd('5:18 PM');
    assert.equal(await allenCard.locator('[data-live="today"]').innerText(),'1h 18m');
    await page.locator('[data-player="ethan"]').getByText('Expected End Time · 5:30 PM',{exact:true}).waitFor();

    await link('History').click();
    const editMissed = button('Edit session starting at 3:40 PM');
    await editMissed.click();
    await form().getByLabel('End',{exact:true}).fill('15:50:00');
    await confirm('Save');
    await form().waitFor({state:'hidden'});
    await link('Today').click();
    await expectAllenEnd('5:20 PM');

    await link('History').click();
    await editMissed.click();
    await form().getByRole('button',{name:'Delete…'}).click();
    await form().getByLabel('Delete this session permanently.').check();
    await confirm('Delete session');
    await form().waitFor({state:'hidden'});
    await link('Today').click();
    await expectAllenEnd('5:30 PM');
    mark('History corrections update the running estimate only for the affected player');

    await page.reload();
    await button('END · Allen').waitFor();
    await button('END · Ethan').waitFor();
    await button('Next week').click();
    await page.clock.setFixedTime(time.allenEnd);
    await button('END · Allen').click();
    await button('START · Allen').waitFor();
    assert.equal(await button('START · Allen').isEnabled(),false);
    assert.equal(await button('END · Ethan').isEnabled(),true);
    assert.equal((await state()).records[0].durationSeconds,3630);
    mark('Independent timers, exact elapsed seconds, reload recovery, and safe future-week browsing');

    await context.setOffline(true);
    await page.goto(base+'?offline=1#today');
    await button('END · Ethan').waitFor();
    await page.clock.setFixedTime(time.ethanEnd);
    await button('END · Ethan').click();
    await button('START · Ethan').waitFor();
    const offlineData = await state();
    assert.equal(offlineData.records.length,2);
    assert.equal(offlineData.records.find(item=>item.player==='ethan').durationSeconds,6315);
    await page.goto(base+'?offline=2#history');
    await page.getByRole('heading',{name:'Weekly totals'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Edit session starting at 4:00 PM'}).count(),2);
    mark('Offline navigation from service-worker cache, finishing a running timer, and reopening its saved record');

    await context.setOffline(false);
    await button('+ Add session').click();
    await form().getByLabel('Start',{exact:true}).fill('00:00:00');
    await form().getByLabel('End',{exact:true}).fill('13:00:00');
    await confirm('Save');
    await text('Session added.').waitFor();
    assert.equal((await state()).records.length,3);
    const edit = page.getByRole('button',{name:'Edit session starting at 12:00 AM'});
    await edit.click();
    await form().getByLabel('End',{exact:true}).fill('12:30:00');
    await confirm('Save');
    await text('Session updated.').waitFor();
    assert.equal((await state()).records.find(item=>item.durationSeconds===45000).modified,true);
    mark('Manual add and edit through History');

    await link('Reports').click();
    await page.getByRole('rowheader',{name:/Overtime.*超时/}).waitFor();
    const report = page.getByRole('article',{name:'Weekly Game Time report'});
    assert.match(await report.innerText(), /每周游戏时间记录/);
    assert.match(await report.innerText(), /Holiday \/ 假日/);
    assert.match(await report.innerText(), /No Game Day \/ 停玩日/);
    assert.match(await report.innerText(), /Custom \/ 自定义/);
    assert.match(await report.innerText(), /Movie Night \/ 电影之夜/);
    const [pdf] = await Promise.all([page.waitForEvent('download'),button('Export PDF').click()]);
    assert.equal(pdf.suggestedFilename(),'Game-Time-2027-01-04_to_2027-01-10.pdf');
    await pdf.saveAs(path.join(screenshots,'export.pdf'));
    await page.pdf({path:path.join(screenshots,'print.pdf'),preferCSSPageSize:true});
    mark('PDF download filename, bilingual report with Holiday, Movie Night, and overtime, and browser print output');

    await link('Settings').click();
    const [backup] = await Promise.all([page.waitForEvent('download'),button('Export').click()]);
    const dataBefore = await state();
    const backupPath = path.join(screenshots,'backup.json');
    await backup.saveAs(backupPath);
    assert.deepEqual(JSON.parse(await fs.readFile(backupPath,'utf8')).data,dataBefore);

    await button('Import').click();
    await form().locator('input[type=file]').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{malformed')});
    await form().getByRole('button',{name:'Review backup'}).click();
    await text('This file is not valid JSON.').waitFor();
    assert.deepEqual(await state(),dataBefore);
    await form().getByRole('button',{name:'Close'}).click();
    await button('Clear').click();
    await form().getByLabel('Clear all Game Time data on this device.').check();
    await confirm('Clear all data');
    await text('Game Time data cleared.').waitFor();
    assert.equal((await state()).records.length,0);
    await button('Set PIN').click();
    await form().getByLabel('Create a six-digit PIN').fill(pin);
    await form().getByLabel('Confirm PIN').fill(pin);
    await form().getByRole('button',{name:'Set PIN',exact:true}).click();
    await text('Parent PIN set.').waitFor();
    await button('Import').click();
    await form().locator('input[type=file]').setInputFiles(backupPath);
    await form().getByRole('button',{name:'Review backup'}).click();
    await form().getByText(/3 saved sessions/).waitFor();
    assert.equal(await form().getByRole('button',{name:'Export current data'}).count(),1);
    await form().getByLabel('Replace the current data with this backup.').check();
    await confirm('Restore backup','Current parent PIN');
    await text('Backup restored.').waitFor();
    assert.deepEqual(await state(),dataBefore);
    mark('Backup download, validation failure, clear confirmation, restore review, and complete restore');

    await link('History').click();
    await edit.click();
    await form().getByRole('button',{name:'Delete…'}).click();
    await form().getByLabel('Delete this session permanently.').check();
    await confirm('Delete session');
    await text('Session deleted.').waitFor();
    assert.equal((await state()).records.length,2);
    mark('History deletion and recalculation');

    await page.clock.setFixedTime(datetime('2027-01-04T22:46:00Z'));
    await link('Today').click();
    await button('START · Allen').click();
    await button('END · Allen').waitFor();
    await page.clock.setFixedTime(time.followingDay);
    await page.goto(base+'?reopen=1#today');
    await button('START · Allen').waitFor();
    const result = await state();
    const automatic = result.records.find(item=>item.automatic);
    assert.equal(automatic.day,'2027-01-04');
    assert.equal(automatic.end,Date.parse('2027-01-05T00:00:00Z'));
    await page.reload();
    assert.equal((await state()).records.filter(item=>item.automatic).length,1);
    assert.deepEqual(errors,[]);
    mark('Late reopen settles at 7:00 PM the prior day exactly once; no browser runtime errors');
    console.log('Test artifacts:', screenshots);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode=1; });
