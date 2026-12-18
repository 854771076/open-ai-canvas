import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";

/** 正式工具编辑人工工程，再回到真实走位页续改并保存。 */
export async function exerciseActorTravel({ page, frame, api, canvasId, check, out }) {
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("travel-sword_fly");
        session.change(() => {
            const actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            actor.path.interpolation = "continuous";
            actor.path.smooth = true;
            for (const point of actor.path.points) {
                delete point.easing;
                delete point.outgoingEasing;
            }
            actor.path.sections = [
                { start: 0, end: 2.5, from: 0.25, to: 2.75 },
                { start: 2.5, end: 5, from: 0.25, to: 2.75 },
            ];
        }, true);
    });
    const saved = () =>
        frame.waitForFunction(
            () => {
                const s = window.__editorDebug.store.getState();
                return s.hostSavePhase === "saved" && s.hostSaveRevision >= s.revision;
            },
            undefined,
            { timeout: 60000 },
        );
    await saved();
    const original = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
    const contract = resolve(out, `ab-handoff-${randomUUID()}.json`);
    writeFileSync(contract, JSON.stringify(original));
    const go = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorActorTravelRoundTrip$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_AB_TRAVEL_CONTRACT_PATH: contract },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(go.status, 0, `${go.stdout}\n${go.stderr}`);
    const received = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
    check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "Agent编排A→B"), migratePrevisDocument(received)), "正式A→B工具保存位置和姿态，保护分割节奏、其他对象、另一戏段及过期快照");
    await frame.waitForFunction(() => window.__editorDebug.store.getState().engineReady);
    const samples = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        const actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
        return [1.25, 3.75, 0, 1.25].map((time) => {
            session.seek(time);
            const root = session.engineOrNull.models.get(actor.id),
                sword = root.getObjectByName("previs-flying-sword");
            return { time, position: root.position.toArray(), sword: sword.visible, height: sword.position.y, base: actor.position[0] };
        });
    });
    for (const sample of samples.filter((sample) => sample.time !== 0)) {
        check(Math.abs(sample.position[0] - sample.base - 2) < 1e-7 && Math.abs(sample.position[2] - 5) < 1e-7 && sample.sword && Math.abs(sample.height - 5.98) < 1e-7, `播放${sample.time}秒：共享源A→B实际移动，御剑高度同步`);
    }
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("travel-sword_fly");
        session.selectPathPoint(1);
        session.focusSelected();
    });
    await frame.getByRole("tab", { name: "走位", exact: true }).click();
    const z = frame.locator("#director-inspector").getByRole("spinbutton").last();
    await z.fill("8");
    await z.press("Enter");
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(1.25);
            return Math.abs(session.engineOrNull.models.get("travel-sword_fly").position.z - 4) < 1e-7;
        }),
        "人工走位页继续修改Agent生成的终点，实际中点随之变化",
    );
    await page.screenshot({ path: resolve(out, "05-ab-path-manual.png") });
    await frame.getByRole("button", { name: "撤销", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(1.25);
            return Math.abs(session.engineOrNull.models.get("travel-sword_fly").position.z - 5) < 1e-7;
        }),
        "一次撤销恢复Agent终点及实际播放",
    );
    await frame.getByRole("button", { name: "恢复此段路径曲线", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(0.625);
            return Math.abs(session.engineOrNull.models.get("travel-sword_fly").position.z - 1.03515625) < 1e-7;
        }),
        "人工可直接清除单段直线覆盖，恢复原生连贯曲线",
    );
    await frame.getByRole("button", { name: "撤销", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(0.625);
            return Math.abs(session.engineOrNull.models.get("travel-sword_fly").position.z - 1.5625) < 1e-7;
        }),
        "撤销恢复单段直线缓动及实际位置",
    );
    await saved();
    return 6;
}
