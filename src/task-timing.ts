import type { TaskTiming } from './types.js'

/** Wall timestamps are for display. Only the monotonic clock measures duration. */
export class TaskTimer {
  private started: number | undefined
  private measurement: TaskTiming | undefined

  constructor(private readonly deliveryId: string,
    private readonly monotonic = () => performance.now(),
    private readonly timestamp = () => new Date().toISOString()) {}

  start(): TaskTiming {
    if (!this.measurement) {
      this.started = this.monotonic()
      this.measurement = { delivery_id: this.deliveryId, started_at: this.timestamp() }
    }
    return { ...this.measurement }
  }

  finish(): void {
    if (this.started === undefined || !this.measurement || this.measurement.finished_at !== undefined) return
    const duration_ms = Math.max(0, Math.round(this.monotonic() - this.started))
    this.measurement = { ...this.measurement, finished_at: this.timestamp(), duration_ms }
  }

  snapshot(): TaskTiming | undefined {
    return this.measurement ? { ...this.measurement } : undefined
  }
}
