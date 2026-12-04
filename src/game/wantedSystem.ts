export type WantedPhase = 'clear' | 'pursuit' | 'search' | 'detained';
export type TrafficOffence = 'dangerous driving' | 'traffic collision' | 'police collision' | 'vehicle theft';
export interface WantedStatus {
  level: number;
  phase: WantedPhase;
  reason: TrafficOffence | null;
  remaining: number;
}

const thresholds = [1, 3, 6, 10, 15, 21];
const severity: Record<TrafficOffence, number> = {
  'dangerous driving': 1,
  'traffic collision': 3,
  'police collision': 6,
  'vehicle theft': 1,
};

export class WantedSystem {
  private points = 0;
  private lostFor = 0;
  private stoppedFor = 0;
  private drivingFor = 0;
  private time = 0;
  private releaseAt = 0;
  private nextReport = 0;
  private phase: WantedPhase = 'clear';
  private reason: TrafficOffence | null = null;

  get level(): number {
    return thresholds.filter(threshold => this.points >= threshold).length;
  }

  report(reason: TrafficOffence): boolean {
    if (this.phase === 'detained' || this.time < this.nextReport) return false;
    this.nextReport = this.time + 1.8;
    this.points = Math.min(thresholds[5], this.points + severity[reason]);
    this.reason = reason;
    this.phase = 'pursuit';
    this.lostFor = 0;
    return true;
  }

  update(dt: number, seen: boolean, officerClose: boolean, speedKmh: number, dangerous: boolean,
    outsideSearch = false, followingRoadLead = false): boolean {
    this.time += dt;
    if (this.phase === 'detained') {
      if (this.time < this.releaseAt) return false;
      this.reset();
      return true;
    }
    if (seen && dangerous) {
      this.drivingFor += dt;
      if (this.drivingFor >= 4) {
        this.report('dangerous driving');
        this.drivingFor = 0;
      }
    } else {
      this.drivingFor = 0;
    }
    if (this.level === 0) return false;
    if (seen) {
      this.lostFor = 0;
      this.phase = 'pursuit';
    } else {
      this.lostFor += dt;
      if (this.lostFor >= 4) this.phase = 'search';
      if (this.lostFor >= 14 + this.level * 5 || (outsideSearch && !followingRoadLead && this.lostFor >= 6 + this.level)) {
        this.reset();
        return false;
      }
    }
    this.stoppedFor = officerClose && seen && speedKmh < 3 ? this.stoppedFor + dt : 0;
    if (this.stoppedFor >= 2.5) {
      this.phase = 'detained';
      this.releaseAt = this.time + 2;
    }
    return false;
  }

  status(): WantedStatus {
    const level = this.level;
    return {
      level, phase: this.phase, reason: this.reason,
      remaining: this.phase === 'search' ? Math.max(0, 14 + level * 5 - this.lostFor) : 0,
    };
  }

  reset(): void {
    this.points = this.lostFor = this.stoppedFor = this.drivingFor = 0;
    this.nextReport = this.time;
    this.phase = 'clear';
    this.reason = null;
  }
}

export function wantedMessage(status: WantedStatus): string {
  if (status.phase === 'detained') return 'Detained · Returning to Porto Ventura';
  if (status.phase === 'search') return `Police searching · ${Math.ceil(status.remaining)} s`;
  return status.reason ? `Police response · ${status.reason}` : 'Police response';
}
