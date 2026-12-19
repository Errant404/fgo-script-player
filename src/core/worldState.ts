/**
 * Persistent player/world-state conditions and per-script branch flags used by
 * `[branch*]`, `[ifClear]`/`[else]`/`[endIf]`, `[flag]`, and `[masterBranch]`.
 */
export class WorldConditionStore {
  masterGender: 'male' | 'female' = 'male'
  defaultQuestCleared = true
  private readonly questClearOverrides: Record<string, boolean> = {}
  ifClearMatched = false
  materialReplay = true
  defaultRouteSelected = false
  private readonly routeSelectOverrides: Record<string, boolean> = {}
  private readonly choiceRouteKeys = new Set<string>()
  revivalEvent = false
  defaultOwnSvtEquip = true
  private readonly svtEquipOverrides: Record<string, boolean> = {}
  grandSvtCount = 1
  private flags: Record<string, string> = {}

  private normalizeId(id: string): string {
    return id.trim().replace(/^0+(?=\d)/, '')
  }

  private routeKey(questId: string, routeId: string): string {
    const q = this.normalizeId(questId)
    const r = this.normalizeId(routeId)
    return q && r ? `${q}:${r}` : ''
  }

  resetPerRun(): void {
    this.flags = {}
    this.ifClearMatched = false
  }

  setFlag(key: string, value: string): void {
    this.flags[key] = value
  }

  getFlag(key: string): string | undefined {
    return this.flags[key]
  }

  getFlagsSnapshot(): Record<string, string> {
    return { ...this.flags }
  }

  isFlagTruthy(key: string): boolean {
    const value = this.flags[key]
    return value !== undefined && value !== '' && value !== 'false' && value !== '0'
  }

  setQuestCleared(questId: string, cleared: boolean | null): boolean {
    const key = this.normalizeId(questId)
    if (!key) return false
    if (cleared === null) {
      delete this.questClearOverrides[key]
    } else {
      this.questClearOverrides[key] = Boolean(cleared)
    }
    return true
  }

  setClearedQuests(questIds: Iterable<string>): void {
    for (const key of Object.keys(this.questClearOverrides)) {
      if (this.questClearOverrides[key] === true) {
        delete this.questClearOverrides[key]
      }
    }
    for (const rawId of questIds) {
      const key = this.normalizeId(rawId)
      if (key) {
        this.questClearOverrides[key] = true
      }
    }
  }

  getClearedQuests(): string[] {
    return Object.keys(this.questClearOverrides).filter(
      (key) => this.questClearOverrides[key] === true,
    )
  }

  isQuestCleared(questId: string): boolean {
    const key = this.normalizeId(questId)
    if (key in this.questClearOverrides) {
      return this.questClearOverrides[key]
    }
    return this.defaultQuestCleared
  }

  hasExplicitQuestCleared(questId: string): boolean {
    const key = this.normalizeId(questId)
    return Boolean(key && this.questClearOverrides[key] === true)
  }

  getQuestClearOverridesSnapshot(): Record<string, boolean> {
    return { ...this.questClearOverrides }
  }

  setRouteSelected(
    questId: string,
    routeId: string,
    selected: boolean | null,
  ): boolean {
    const key = this.routeKey(questId, routeId)
    if (!key) return false
    if (selected === null) {
      delete this.routeSelectOverrides[key]
    } else {
      this.routeSelectOverrides[key] = Boolean(selected)
    }
    return true
  }

  recordChoiceRoute(questIdPrefix: string, routeId: string, selected: boolean): void {
    const key = this.routeKey(questIdPrefix, routeId)
    if (!key) return
    this.choiceRouteKeys.add(key)
    this.routeSelectOverrides[key] = selected
  }

  clearChoiceRouteOverrides(): void {
    for (const key of this.choiceRouteKeys) {
      delete this.routeSelectOverrides[key]
    }
    this.choiceRouteKeys.clear()
  }

  isRouteSelected(questId: string, routeId: string): boolean {
    const key = this.routeKey(questId, routeId)
    if (key && key in this.routeSelectOverrides) {
      return this.routeSelectOverrides[key]
    }
    return this.defaultRouteSelected
  }

  setOwnedSvtEquip(svtEquipId: string, owned: boolean): boolean {
    const key = this.normalizeId(svtEquipId)
    if (!key) return false
    this.svtEquipOverrides[key] = Boolean(owned)
    return true
  }

  hasSvtEquip(svtEquipId: string): boolean {
    const key = this.normalizeId(svtEquipId)
    if (key in this.svtEquipOverrides) {
      return this.svtEquipOverrides[key]
    }
    return this.defaultOwnSvtEquip
  }

  setGrandSvtCount(count: number): void {
    this.grandSvtCount = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0))
  }
}
