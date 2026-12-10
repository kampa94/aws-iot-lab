import type {QueryKey} from "./query-params";

export interface Page<Item, Key = QueryKey> {
    readonly items: readonly Item[];
    readonly lastEvaluatedKey?: Key;
}

export type FetchPage<Item, Key> = (
    exclusiveStartKey?: Key,
) => Promise<Page<Item, Key>>;

/** Follows every page unless maxItems is supplied and reached. */
export async function paginate<Item, Key = QueryKey>(
    fetchPage: FetchPage<Item, Key>,
    maxItems?: number,
): Promise<Item[]> {
    if (
        maxItems !== undefined &&
        (!Number.isSafeInteger(maxItems) || maxItems < 1)
    ) {
        throw new RangeError("maxItems must be a positive safe integer.");
    }

    const collected: Item[] = [];
    let exclusiveStartKey: Key | undefined;

    while (true) {
        const page = await fetchPage(exclusiveStartKey);
        for (const item of page.items) {
            if (maxItems !== undefined && collected.length >= maxItems) {
                break;
            }
            collected.push(item);
        }

        if (maxItems !== undefined && collected.length >= maxItems) {
            return collected;
        }
        if (page.lastEvaluatedKey === undefined) {
            return collected;
        }
        exclusiveStartKey = page.lastEvaluatedKey;
    }
}
