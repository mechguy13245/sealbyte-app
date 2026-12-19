import postgres from 'postgres'

// Reserve before sending any paid request, including explicit retries. Concurrent
// instances contend on one row. The database clock sets the UTC day boundary.
export function usageMeter(sql, limit) {
  return {
    async reserve() {
      const [row] = await sql`
        insert into sealbyte.model_usage (day, attempts)
        values ((now() at time zone 'UTC')::date, 1)
        on conflict (day) do update set attempts = model_usage.attempts + 1
          where model_usage.attempts < ${limit}
        returning day::text as day`
      return row?.day
    },
    async complete(day, usage) {
      const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0)
      await sql`
        update sealbyte.model_usage set completed = completed + 1,
          input_tokens = input_tokens + ${count(usage?.prompt_tokens)},
          output_tokens = output_tokens + ${count(usage?.completion_tokens)}
        where day = ${day}::date`
    },
  }
}

export function supabaseMeter({ databaseUrl, databaseCA, dailyLimit }) {
  const sql = postgres(databaseUrl, {
    prepare: false,
    max_pipeline: 1,
    max: 2,
    idle_timeout: 8,
    connect_timeout: 6,
    ssl: { rejectUnauthorized: true, ca: databaseCA },
  })
  return usageMeter(sql, dailyLimit)
}
