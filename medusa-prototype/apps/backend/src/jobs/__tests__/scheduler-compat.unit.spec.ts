// Exercise the real consumers of the legacy cron-parser API. No Redis connection.
const { getNextMillis } = require("bullmq")
const { scheduleJob } = require("node-schedule")

describe("checkout and payment job schedules", () => {
  const start = new Date("2099-01-10T12:34:12Z")
  const nextMinute = new Date("2099-01-10T12:35:00Z")

  it("calculates BullMQ's next minute and respects the configured timezone", () => {
    expect(getNextMillis(+start, { pattern: "* * * * *" })).toBe(+nextMinute)
    expect(getNextMillis(+start, { pattern: "35 15 * * *", tz: "Europe/Moscow" }))
      .toBe(+nextMinute)
  })

  it("handles a bounded node-schedule rule using the same CronDate class", () => {
    const job = scheduleJob(
      { start, end: nextMinute, rule: "* * * * *", tz: "UTC" },
      () => {}
    )
    try {
      expect(job.nextInvocation().getTime()).toBe(+nextMinute)
    } finally {
      job?.cancel()
    }
  })

  it("rejects a node-schedule rule ending before the first invocation", () => {
    const job = scheduleJob(
      { start, end: new Date(+nextMinute - 1000), rule: "* * * * *", tz: "UTC" },
      () => {}
    )
    try {
      expect(job).toBeNull()
    } finally {
      job?.cancel()
    }
  })
})

export {}
