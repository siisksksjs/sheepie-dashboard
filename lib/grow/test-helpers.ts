type Row = Record<string, unknown>
type Result = { data: unknown; error: { message: string } | null }

const MAX_ROWS = 1000

/** Reads "a.b" paths are not supported: the Grow queries never filter on nested rows. */
class FakeQuery implements PromiseLike<Result> {
  private filters: ((row: Row) => boolean)[] = []
  private sorts: { column: string; ascending: boolean }[] = []
  private window: [number, number] = [0, MAX_ROWS - 1]
  private one = false
  private removing = false
  private adding: Row[] | null = null
  private changes: Row | null = null
  private conflictColumn: string | null = null
  private keepingOld = false
  private returning = false

  constructor(
    private readonly table: string,
    private readonly rows: Row[] | undefined,
    private readonly failure: string | undefined
  ) {}

  /** After a write, asks for the written rows back, as Supabase does. */
  select() {
    this.returning = true
    return this
  }
  insert(rows: Row | Row[]) {
    this.adding = [rows].flat()
    return this
  }
  update(values: Row) {
    this.changes = values
    return this
  }
  upsert(rows: Row | Row[], { onConflict, ignoreDuplicates = false }: { onConflict: string; ignoreDuplicates?: boolean }) {
    this.adding = [rows].flat()
    this.conflictColumn = onConflict
    this.keepingOld = ignoreDuplicates
    return this
  }
  is(column: string, value: null) {
    if (value !== null) throw new Error("FakeQuery only knows is(column, null)")
    return this.where((row) => row[column] === null || row[column] === undefined)
  }
  delete() {
    this.removing = true
    return this
  }
  eq(column: string, value: unknown) {
    return this.where((row) => row[column] === value)
  }
  neq(column: string, value: unknown) {
    return this.where((row) => row[column] !== value)
  }
  in(column: string, values: readonly unknown[]) {
    return this.where((row) => values.includes(row[column]))
  }
  gte(column: string, value: string | number) {
    return this.where((row) => row[column] !== null && (row[column] as string | number) >= value)
  }
  gt(column: string, value: string | number) {
    return this.where((row) => row[column] !== null && (row[column] as string | number) > value)
  }
  lte(column: string, value: string | number) {
    return this.where((row) => row[column] !== null && (row[column] as string | number) <= value)
  }
  lt(column: string, value: string | number) {
    return this.where((row) => row[column] !== null && (row[column] as string | number) < value)
  }
  not(column: string, operator: "is", value: null) {
    if (operator !== "is" || value !== null) throw new Error("FakeQuery only knows not(column, 'is', null)")
    return this.where((row) => row[column] !== null && row[column] !== undefined)
  }
  order(column: string, { ascending = true } = {}) {
    this.sorts.push({ column, ascending })
    return this
  }
  limit(count: number) {
    this.window = [0, Math.min(count, MAX_ROWS) - 1]
    return this
  }
  range(from: number, to: number) {
    this.window = [from, Math.min(to, from + MAX_ROWS - 1)]
    return this
  }
  /** Unlike Supabase, no row is not an error here. */
  single() {
    return this.maybeSingle()
  }
  maybeSingle() {
    this.one = true
    return this
  }

  then<A = Result, B = never>(
    done?: ((value: Result) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    return Promise.resolve(this.run()).then(done, failed)
  }

  private where(filter: (row: Row) => boolean) {
    this.filters.push(filter)
    return this
  }

  private run(): Result {
    if (this.failure) return { data: null, error: { message: this.failure } }
    if (!this.rows) return { data: null, error: { message: `unknown table ${this.table}` } }
    if (this.adding) return this.written(this.adding.map((row) => this.store(row)).filter((row) => row !== null))
    if (this.changes) {
      const matched = this.rows.filter((row) => this.filters.every((filter) => filter(row)))
      for (const row of matched) Object.assign(row, this.changes)
      return this.written(matched)
    }
    if (this.removing) {
      const kept = this.rows.filter((row) => !this.filters.every((filter) => filter(row)))
      this.rows.splice(0, this.rows.length, ...kept)
      return { data: null, error: null }
    }
    const found = this.rows
      .filter((row) => this.filters.every((filter) => filter(row)))
      .sort((a, b) => {
        for (const { column, ascending } of this.sorts) {
          const [left, right] = [a[column] as string | number, b[column] as string | number]
          if (left !== right) return (left < right ? -1 : 1) * (ascending ? 1 : -1)
        }
        return 0
      })
      .slice(this.window[0], this.window[1] + 1)
    return { data: this.one ? (found[0] ?? null) : found, error: null }
  }

  /** Null when the old row is kept: Supabase does not give that one back. */
  private store(row: Row): Row | null {
    const column = this.conflictColumn
    const old = column ? this.rows!.find((other) => other[column] === row[column]) : undefined
    if (old) return this.keepingOld ? null : Object.assign(old, row)
    const added = { id: `new-${this.rows!.length + 1}`, ...row }
    this.rows!.push(added)
    return added
  }

  private written(rows: Row[]): Result {
    return { data: this.returning ? rows.map((row) => ({ ...row })) : null, error: null }
  }
}

/** An in-memory Supabase that really filters, sorts and cuts results at 1,000 rows. */
export function fakeSupabase(
  tables: Record<string, Row[]>,
  { failing = {}, rpc = {} }: { failing?: Record<string, string>; rpc?: Record<string, unknown> } = {}
) {
  return {
    from: (table: string) => new FakeQuery(table, tables[table], failing[table]),
    rpc: async (name: string, args?: Record<string, unknown>) => {
      if (!(name in rpc)) return { data: null, error: { message: `unknown function ${name}` } }
      const answer = rpc[name]
      return { data: typeof answer === "function" ? answer(args) : answer, error: null }
    },
  }
}
