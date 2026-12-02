import assert from "node:assert/strict";
import { resolve } from "node:path";

/** 为真实页面准备一个2倍慢放片段，后续操作全部通过时间线指针和键盘完成。 */
export async function exerciseTravelTimeline({ page, frame, check, out }) {
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.change(() => {
            const actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            actor.path.sections = [{ start: 0, end: 5, from: 0.25, to: 2.75 }];
        }, false);
        session.selectEntity("travel-sword_fly");
    });
    const timeline = frame.getByRole("button", { name: "动画时间轴", exact: true });
    if ((await timeline.getAttribute("aria-pressed")) !== "true") await timeline.click();
    const filter = frame.getByRole("combobox", { name: "轨道筛选", exact: true });
    await filter.click();
    await frame
        .locator(".ant-select-dropdown:visible .ant-select-item-option-content")
        .filter({ hasText: /^选中及关联机位$/ })
        .click();
    const track = frame.locator(".timeline__object.is-selected");
    const moving = () => track.locator(".clip--world-travel:not(.clip--world-travel-hold)");
    const read = () =>
        frame.evaluate(() => {
            const { session } = window.__editorDebug,
                actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            return { travel: structuredClone(actor.worldActor.travels[0]), path: JSON.stringify(actor.path), undo: session.history.undoStack.length, selection: window.__editorDebug.store.getState().worldTravelSelection };
        });
    const drag = async (clip, seconds, edge) => {
        await clip.scrollIntoViewIfNeeded();
        const lane = await clip.locator("..").boundingBox();
        const box = await clip.boundingBox();
        assert.ok(box && lane);
        const extent = await frame.evaluate(() => Math.max(8, window.__editorDebug.session.project.duration, window.__editorDebug.store.getState().time));
        const x = edge === "start" ? box.x + 3 : edge === "end" ? box.x + box.width - 3 : box.x + box.width / 2;
        await page.mouse.move(x, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(x + (seconds / extent) * lane.width, box.y + box.height / 2, { steps: 10 });
        await page.mouse.up();
    };
    await moving().first().waitFor();
    check((await moving().count()) === 1, "特殊位移按慢放路径显示真实播放区间");
    const original = await read();
    await page.screenshot({ path: resolve(out, "timeline-01-initial.png") });
    await drag(moving().first(), -1, "end");
    let current = await read();
    check(Math.abs(current.travel.duration - 2) < 0.025 && current.travel.start === 0.25 && current.path === original.path, "拖动位移右端按路径速度换算源时长，位置曲线不变");
    await drag(moving().first(), 0.5);
    current = await read();
    check(Math.abs(current.travel.start - 0.5) < 0.025 && Math.abs(current.travel.duration - 2) < 0.025 && current.travel.id === original.travel.id, "拖动位移主体按慢放倍率移动源时间并保留身份");
    const end = current.travel.start + current.travel.duration;
    await drag(moving().first(), 0.5, "start");
    current = await read();
    check(Math.abs(current.travel.start - 0.75) < 0.025 && Math.abs(current.travel.start + current.travel.duration - end) < 1e-8 && current.path === original.path, "拖动位移左端裁剪起点并保持结束源时间");
    check(current.undo === original.undo + 3 && current.selection?.id === original.travel.id, "三次位移手势各提交一次撤销，选区继续跟随源段");
    const sourceStart = frame.getByRole("spinbutton", { name: "位移开始源秒", exact: true });
    await sourceStart.fill("3");
    await sourceStart.press("Enter");
    const refused = await read();
    check(Math.abs(Number(await sourceStart.inputValue()) - current.travel.start) < 1e-7 && JSON.stringify(refused.travel) === JSON.stringify(current.travel) && refused.undo === current.undo, "动作面板拒绝越源时间输入并恢复真实数值，不提交历史");
    await moving().first().click();
    await page.keyboard.press("Delete");
    await page.keyboard.press("Delete");
    check(
        await frame.evaluate(() => {
            const actor = window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly");
            return actor && actor.worldActor.travels.length === 0 && actor.path.points.length === 2;
        }),
        "连续Delete只删除所选位移姿态，保留演员和走位路径",
    );
    await page.keyboard.press("ControlOrMeta+z");
    await moving().first().waitFor();
    check((await read()).travel.id === original.travel.id, "键盘撤销恢复原位移身份与裁剪结果");
    const beforeCancel = await read();
    const clip = moving().first();
    await clip.scrollIntoViewIfNeeded();
    const box = await clip.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, { steps: 4 });
    await page.keyboard.press("Escape");
    const released = (await frame.locator(".lane.is-dragging").count()) === 0;
    await page.mouse.up();
    current = await read();
    check(released && JSON.stringify(current.travel) === JSON.stringify(beforeCancel.travel) && current.undo === beforeCancel.undo, "Esc取消位移拖动并释放监听样式，不提交历史或留下半次修改");
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.change(() => {
            const actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            actor.path.sections = [
                { start: 0, end: 5, from: 0.25, to: 2 },
                { start: 7, end: 12, from: 0.25, to: 2 },
            ];
            session.project.duration = 14;
        }, false);
    });
    check((await moving().count()) === 2 && (await track.locator(".clip--world-travel-hold").count()) === 2, "重复路径显示两次位移与两段停留，停留不提供裁剪手柄");
    check((await track.locator(".clip--world-travel-hold [data-resize]").count()) === 0, "姿态保持区间不伪装成可重定时的独立源段");
    const beforeRepeat = await read();
    await drag(moving().nth(1), 0.5);
    current = await read();
    check(Math.abs(current.travel.start - beforeRepeat.travel.start - 0.175) < 0.02 && current.path === beforeRepeat.path && (await track.locator(".clip--world-travel.is-selected").count()) === 4, "拖动第二次出现同步编辑共享源段，所有出现同时选中");
    const replayPath = (await read()).path;
    await frame.evaluate(() =>
        window.__editorDebug.session.change(() => {
            const actor = window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly");
            actor.path.sections = [{ start: 0, end: 5, from: 0.25, to: 0.5 }];
        }, false),
    );
    await track.getByRole("button", { name: "未播放的位移姿态 御剑", exact: true }).click();
    check((await read()).selection?.id === original.travel.id && (await moving().count()) === 0, "被走位片段裁掉的位移明确显示未播放，仍可选中修复");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal((await read()).path, replayPath);
    await frame.evaluate(() => {
        const { session } = window.__editorDebug,
            actor = session.project.entities.find((e) => e.id === "travel-sword_fly"),
            travel = actor.worldActor.travels[0],
            section = actor.path.sections[0];
        session.selectWorldTravel(actor.id, travel.id);
        session.seek(section.start + ((travel.start + travel.duration / 2 - section.from) / (section.to - section.from)) * (section.end - section.start));
        session.focusSelected();
    });
    await page.screenshot({ path: resolve(out, "timeline-02-repeated.png") });
}
