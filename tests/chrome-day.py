import asyncio, re
from playwright.async_api import async_playwright
ROOT='/mnt/user-data/uploads/SuperMemoCourses'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width':1366,'height':860})
        await ctx.add_init_script("delete window.showDirectoryPicker; delete window.showOpenFilePicker;")
        pg = await ctx.new_page(); logs=[]
        pg.on('console', lambda m: logs.append(m.type+': '+m.text) if m.type in ('error','warning') else None); pg.on('pageerror', lambda e: logs.append('ERR '+str(e)))
        await pg.goto('file:///home/claude/smweb/dist/rytm.html')
        async with pg.expect_file_chooser() as fc: await pg.click('text=Wybierz folder z kursami')
        await (await fc.value).set_files(ROOT)
        await pg.wait_for_selector('.plan-t', timeout=60000); await pg.screenshot(path='/tmp/d1.png')
        async with pg.expect_file_chooser() as fc: await pg.click('.hint >> text=Wczytaj z SuperMemo')
        await (await fc.value).set_files('/tmp/smdbtest/Repetitions.dat')
        await pg.wait_for_selector('.toast'); await pg.wait_for_timeout(500); await pg.screenshot(path='/tmp/d2.png')
        await pg.click('#plan .pc:has-text("Advanced")'); await pg.wait_for_selector('.sheet .q', timeout=30000); await pg.wait_for_timeout(500)
        await pg.screenshot(path='/tmp/d3.png')
        seq=[3,2,1,3,3,3,3,3,  3,3,1,3,  3,3,2,3,3,3]  # oceny po kolei
        for i in range(40):
            kind = await pg.eval_on_selector('.crumbs .kind', 'e=>e.className')
            where = await pg.text_content('#where')
            await pg.keyboard.press('Enter'); await pg.wait_for_selector('.grade, #grades .btn', timeout=5000)
            if i==0: await pg.screenshot(path='/tmp/d4.png')
            if 'drill' in kind:
                g = '2'
            else:
                g = str(seq[i]) if i < len(seq) else '3'
            if i==2: await pg.screenshot(path='/tmp/d5.png')
            await pg.keyboard.press(g); await pg.wait_for_timeout(450)
            done = await pg.query_selector('text=Wszystko zrobione')
            print(i, where, kind.split()[-1], 'ocena', g)
            if done: break
        await pg.screenshot(path='/tmp/d6.png')
        await pg.click('#navCal'); await pg.wait_for_selector('.grid'); await pg.screenshot(path='/tmp/d7.png')
        await pg.click('#navToday'); await pg.wait_for_selector('.plan-t'); await pg.screenshot(path='/tmp/d8.png')
        await pg.wait_for_timeout(2000)
        await pg.reload(); await pg.wait_for_timeout(800)
        async with pg.expect_file_chooser() as fc: await pg.click('text=Wybierz folder z kursami')
        await (await fc.value).set_files(ROOT)
        await pg.wait_for_selector('.plan-t', timeout=60000); await pg.wait_for_timeout(300)
        print('after reload:', (await pg.inner_text('.plan-t')).replace('\n',' | ')[:400])
        print('\n'.join(logs))
        await b.close()
asyncio.run(main())
