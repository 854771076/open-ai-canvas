import { expect, test } from "bun:test";
import { InspectorNavigation } from "../director-desk/src/state/inspector-navigation.ts";

test("属性面板逐级返回对象和页签，并保留离开前的滚动位置", () => {
    const history = new InspectorNavigation();
    history.visit("project:scene", { entityId: "actor", tab: "base", scrollTop: 0 });
    history.visit("project:scene", { entityId: "actor", tab: "path", scrollTop: 0 }, 180);
    history.visit("project:scene", { entityId: "", tab: "environment", scrollTop: 0 }, 60);
    expect(history.back(() => true)).toEqual({ entityId: "actor", tab: "path", scrollTop: 60 });
    expect(history.back(() => true)).toEqual({ entityId: "actor", tab: "base", scrollTop: 180 });
    expect(history.back(() => true)).toEqual({ entityId: "", tab: "environment", scrollTop: 0 });
    expect(history.canBack).toBe(false);
});

test("已删除对象或失效页签跳过，导航记录不跨工程与戏段", () => {
    const history = new InspectorNavigation();
    history.visit("one", { entityId: "removed", tab: "base", scrollTop: 0 });
    history.visit("one", { entityId: "live", tab: "keys", scrollTop: 0 });
    expect(history.back((entry) => entry.entityId !== "removed").entityId).toBe("");
    history.visit("one", { entityId: "live", tab: "path", scrollTop: 0 });
    history.visit("two", { entityId: "", tab: "environment", scrollTop: 0 });
    expect(history.canBack).toBe(false);
    expect(history.back(() => true).entityId).toBe("");
});

test("相同位置的普通编辑不增加返回步骤，连续导航容量有界", () => {
    const history = new InspectorNavigation();
    history.visit("one", { entityId: "", tab: "environment", scrollTop: 0 });
    for (let i = 0; i < 100; i++) history.visit("one", { entityId: "", tab: "environment", scrollTop: 0 });
    expect(history.canBack).toBe(false);
    for (let i = 0; i < 100; i++) history.visit("one", { entityId: String(i), tab: "base", scrollTop: 0 });
    let count = 0;
    while (history.canBack && count < 100) {
        history.back(() => true);
        count++;
    }
    expect(count).toBe(33);
});
