import { GET } from "../catalog-quality/route"

describe("catalog quality listing", () => {
  it("filters across query pages before paginating the result", async () => {
    const graph = jest.fn()
      .mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, title: "Other", images: [{ url: "/photo" }] })) })
      .mockResolvedValueOnce({ data: [{ id: "match", title: "Needle", images: [] }] })
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() }
    await GET({ query: { filter: "noPhotos", q: "needle" }, scope: { resolve: () => ({ graph }) } } as never, res as never)
    expect(graph).toHaveBeenCalledTimes(2)
    expect(graph.mock.calls[1][0].pagination.skip).toBe(100)
    expect(res.json).toHaveBeenCalledWith({ products: [expect.objectContaining({ id: "match", noPhotos: true })], count: 1,
      summary: { all: 1, incomplete: 1, readyDrafts: 0, warnings: 1 } })
  })
  it("counts blockers separately and keeps summary independent of the selected filter", async () => {
    const ready = { id: "ok", title: "Shirt", status: "draft", metadata: { catalog_profile: { model: "MM-42" } },
      images: [{ id: "i" }], categories: [{ id: "c" }], variants: [{ price_set: { prices: [{ currency_code: "rub", amount: 100 }] } }] }
    const needsPhoto = { ...ready, id: "blocked", status: "published", images: [] }
    const graph = jest.fn().mockResolvedValue({ data: [ready, needsPhoto] })
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() }
    await GET({ query: { filter: "readyDrafts", q: "mm-42" }, scope: { resolve: () => ({ graph }) } } as never, res as never)
    expect(res.json).toHaveBeenCalledWith({ products: [expect.objectContaining({ id: "ok", article: "MM-42", blockers: [],
      warnings: expect.arrayContaining([expect.objectContaining({ section: "details" })]) })], count: 1,
      summary: { all: 2, incomplete: 1, readyDrafts: 1, warnings: 2 } })
    await GET({ query: { filter: "incomplete" }, scope: { resolve: () => ({ graph }) } } as never, res as never)
    expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({ count: 1,
      products: [expect.objectContaining({ id: "blocked", blockers: [{ section: "photos", label: "Фото товара" }] })] }))
  })
  it("rejects invalid pagination and unknown filters", async () => {
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() }
    await GET({ query: { offset: "-1" } } as never, res as never)
    expect(res.status).toHaveBeenCalledWith(400)
    await GET({ query: { filter: "unsupported" } } as never, res as never)
    expect(res.status).toHaveBeenCalledTimes(2)
  })
})
