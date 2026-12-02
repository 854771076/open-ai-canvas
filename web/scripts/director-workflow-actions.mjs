import assert from "node:assert/strict";

/** 只通过真实控件编辑；调试接口只读取工程或采样播放头，不能代替人工写路径。 */
export async function directorWorkflowActions(page, frame, check) {
    const inspector = frame.getByRole("complementary", { name: "属性面板", exact: true });
    const asset = async (name) => {
        const button = frame.getByRole("button", { name: "资产", exact: true });
        if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
        await frame.getByPlaceholder("搜索白模资产", { exact: true }).fill(name);
        await frame.locator(".asset-card").filter({ hasText: name }).first().click();
        return frame.evaluate(() => window.__editorDebug.store.getState().selected);
    };
    const actorId = await asset("标准成年人物");
    const x = inspector.locator(".transform-matrix .field-row").first().getByRole("spinbutton", { name: "X", exact: true });
    await x.fill("1");
    await x.press("Enter");
    check(
        await frame.evaluate((id) => {
            const { session } = window.__editorDebug;
            const actor = session.project.entities.find((item) => item.id === id);
            return actor?.kind === "actor" && actor.position[0] === 1 && session.engineOrNull.worldBounds(id).max.y > 1;
        }, actorId),
        "真实画布从资产入口添加角色，并通过位置控件摆位实际模型",
    );
    await inspector.getByRole("tab", { name: "动作", exact: true }).click();
    await inspector.getByText("行走循环", { exact: true }).click();
    check(
        await frame.evaluate((id) => {
            const clips = window.__editorDebug.session.project.entities.find((item) => item.id === id).clips;
            return clips.length === 1 && clips[0].action === "walk" && clips[0].start === 0;
        }, actorId),
        "首个动作从当前播放头开始，不被自动待机片段挤到场景末尾",
    );
    await inspector.getByRole("tab", { name: "走位", exact: true }).click();
    await inspector.getByRole("button", { name: "画路线", exact: true }).click();
    const canvas = frame.locator(".viewport__panel--stage canvas");
    const bounds = await canvas.boundingBox();
    assert.ok(bounds);
    for (const fraction of [0.35, 0.65]) await canvas.click({ position: { x: bounds.width * fraction, y: bounds.height * 0.7 } });
    await inspector.getByRole("button", { name: "完成路线", exact: true }).click();
    const path = await frame.evaluate((id) => window.__editorDebug.session.project.entities.find((item) => item.id === id).path, actorId);
    check(path?.points.length === 3 && path.points.at(-1).time > path.points[0].time, "通过视口连续点选创建走位，完成后保留带时间的三个路径点");
    await inspector.getByRole("tab", { name: "动作", exact: true }).click();
    const timelineToggle = frame.getByRole("button", { name: "动画时间轴", exact: true });
    if ((await timelineToggle.getAttribute("aria-pressed")) !== "true") await timelineToggle.click();
    await frame.evaluate(() => window.__editorDebug.session.seek(1));
    await inspector.getByRole("button", { name: "在播放头分割", exact: true }).click();
    check(await frame.evaluate((id) => window.__editorDebug.session.project.entities.find((item) => item.id === id).clips.length === 2, actorId), "动作可在播放头分割为两个原生时间线片段");
    const row = frame.locator(".timeline__object").filter({ has: frame.locator(".track-label__name", { hasText: "标准成年人物" }) });
    const clip = row.locator("button.clip").last();
    const clipBounds = await clip.boundingBox();
    const laneBounds = await row.locator(".lane--object").boundingBox();
    assert.ok(clipBounds && laneBounds);
    const beforeMove = await frame.evaluate((id) => window.__editorDebug.session.project.entities.find((item) => item.id === id).clips.at(-1).start, actorId);
    await page.mouse.move(clipBounds.x + clipBounds.width / 2, clipBounds.y + clipBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(clipBounds.x + clipBounds.width / 2 + laneBounds.width * 0.08, clipBounds.y + clipBounds.height / 2, { steps: 8 });
    await page.mouse.up();
    check(await frame.evaluate(({ id, before }) => window.__editorDebug.session.project.entities.find((item) => item.id === id).clips.at(-1).start > before, { id: actorId, before: beforeMove }), "在真实时间线上拖动片段改变起点");
    const moved = await clip.boundingBox();
    const handle = await clip.locator(".clip__handle").boundingBox();
    assert.ok(moved && handle);
    const beforeTrim = await frame.evaluate((id) => window.__editorDebug.session.project.entities.find((item) => item.id === id).clips.at(-1).end, actorId);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + laneBounds.width * 0.04, handle.y + handle.height / 2, { steps: 6 });
    await page.mouse.up();
    check(await frame.evaluate(({ id, before }) => window.__editorDebug.session.project.entities.find((item) => item.id === id).clips.at(-1).end > before, { id: actorId, before: beforeTrim }), "拖动时间线片段边缘可调整结束时间");
    const playback = await frame.evaluate((id) => {
        const { session } = window.__editorDebug;
        const samples = [0, 2].map((time) => {
            session.seek(time);
            const root = session.engineOrNull.models.get(id);
            const rig = session.engineOrNull.rigs.get(id);
            return { position: root.position.toArray(), hips: rig?.hips.quaternion.toArray() };
        });
        return samples;
    }, actorId);
    check(Math.hypot(...playback[0].position.map((value, index) => value - playback[1].position[index])) > 0.1, "人工路径在实际模型求值中产生位移");
    const propId = await asset("椅子");
    check(await frame.evaluate((id) => Boolean(window.__editorDebug.session.engineOrNull.worldBounds(id)), propId), "人工添加道具并生成实际几何");
    await frame.getByRole("toolbar", { name: "常用工具", exact: true }).getByRole("button", { name: "添加机位", exact: true }).click();
    const cameraId = await frame.evaluate(() => window.__editorDebug.store.getState().selected);
    await frame.getByRole("button", { name: "运镜", exact: true }).click();
    await frame.getByRole("tab", { name: "世界手法", exact: true }).click();
    const worldMoves = frame.getByRole("region", { name: "世界运镜轨道", exact: true });
    await worldMoves.getByRole("spinbutton", { name: "世界运镜开始秒数", exact: true }).fill("0");
    await worldMoves.getByRole("spinbutton", { name: "世界运镜用时秒数", exact: true }).fill("2");
    await worldMoves.getByRole("button", { name: "添加世界运镜", exact: true }).click();
    const cameraSamples = await frame.evaluate((id) => {
        const { session } = window.__editorDebug;
        return [0, 2].map((time) => {
            session.seek(time);
            return session.engineOrNull.shotCameraFor(id).position.toArray();
        });
    }, cameraId);
    check(Math.hypot(...cameraSamples[0].map((value, index) => value - cameraSamples[1][index])) > 0.1, "人工新增机位及推镜，实际摄影机随时间移动");
    await frame.getByRole("button", { name: "回到开头", exact: true }).click();
    await frame.getByRole("button", { name: "播放", exact: true }).click();
    await frame.waitForFunction(() => window.__editorDebug.store.getState().time > 0.2);
    await frame.getByRole("button", { name: "暂停", exact: true }).click();
    check(await frame.evaluate(() => window.__editorDebug.store.getState().time > 0 && !window.__editorDebug.store.getState().playing), "时间线播放和暂停推进真实场景时间");
    await frame.getByRole("button", { name: "回到开头", exact: true }).click();
    return { actorId, propId, cameraId, duration: await frame.evaluate(() => window.__editorDebug.session.project.duration) };
}
