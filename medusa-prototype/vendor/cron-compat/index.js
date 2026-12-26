// BullMQ 5.13 and node-schedule 2 still call the v4 parser entry point.
const { CronExpressionParser } = require("cron-parser-v5")

exports.parseExpression = (pattern, options) => CronExpressionParser.parse(pattern, options)
