export type ReviewTopic = "comfort" | "size" | "delivery" | "material" | "noise" | "smell"

/** Starts of Indonesian words, so "bahan" also finds "bahannya". Edit this list to tune the tags. */
export const TOPIC_WORDS: Record<ReviewTopic, string[]> = {
  comfort: ["nyaman", "empuk", "lembut", "enak", "sakit", "pegal"],
  size: ["ukuran", "kecil", "besar", "kebesaran", "kekecilan", "longgar", "sempit", "pas"],
  delivery: ["kirim", "pengiriman", "sampai", "cepat", "lama", "packing", "kemasan"],
  material: ["bahan", "katun", "kain", "jahitan", "kualitas"],
  noise: ["suara", "bising", "berisik", "kedap", "hening"],
  smell: ["bau", "aroma", "wangi"],
}

/** Too short to match as a start: "pas" would also find "pasti" and "pasang". */
const WHOLE_WORDS = new Set(["pas"])

export function reviewTopics(body: string | null): ReviewTopic[] {
  const found = body?.toLowerCase().match(/\p{L}+/gu) ?? []
  return (Object.keys(TOPIC_WORDS) as ReviewTopic[]).filter((topic) =>
    TOPIC_WORDS[topic].some((start) =>
      found.some((word) => (WHOLE_WORDS.has(start) ? word === start : word.startsWith(start)))
    )
  )
}
