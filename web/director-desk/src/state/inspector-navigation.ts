import type { InspectorTab } from "./editor-store.ts";

export interface InspectorLocation {
    entityId: string;
    tab: InspectorTab;
    scrollTop: number;
}
const same = (a: InspectorLocation, b: InspectorLocation) => a.entityId === b.entityId && a.tab === b.tab;

/** 属性导航独立于工程撤销，限定当前工程和戏段，最多保留 32 个位置。 */
export class InspectorNavigation {
    private scope = "";
    private current: InspectorLocation = { entityId: "", tab: "environment", scrollTop: 0 };
    private entries: InspectorLocation[] = [];
    visit(scope: string, next: InspectorLocation, previousScrollTop = 0) {
        if (scope !== this.scope) {
            this.scope = scope;
            this.entries = [];
        } else if (!same(this.current, next)) this.entries = [...this.entries.slice(-31), { ...this.current, scrollTop: previousScrollTop }];
        this.current = next;
    }
    get canBack() {
        return this.entries.length > 0 || this.current.entityId !== "" || this.current.tab !== "environment";
    }
    back(valid: (location: InspectorLocation) => boolean): InspectorLocation {
        let previous: InspectorLocation | undefined;
        while ((previous = this.entries.pop())) {
            if (valid(previous) && !same(previous, this.current)) {
                this.current = previous;
                return previous;
            }
        }
        this.current = { entityId: "", tab: "environment", scrollTop: 0 };
        return this.current;
    }
}
