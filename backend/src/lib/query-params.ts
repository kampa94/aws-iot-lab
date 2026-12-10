export type TelemetryItem = Record<string, unknown>;
export type QueryKey = Record<string, string>;

/** Structural QueryCommand input, declared locally to keep this module AWS-free. */
export interface QueryParameters {
    readonly TableName: string;
    readonly KeyConditionExpression: string;
    readonly ExpressionAttributeNames: Record<string, string>;
    readonly ExpressionAttributeValues: Record<string, string>;
    readonly ScanIndexForward: false;
    readonly Limit?: number;
    readonly ExclusiveStartKey?: QueryKey;
}

export function buildLatestQuery(
    tableName: string,
    deviceId: string,
): QueryParameters {
    return {
        TableName: tableName,
        KeyConditionExpression: "#deviceId = :deviceId",
        ExpressionAttributeNames: {"#deviceId": "deviceId"},
        ExpressionAttributeValues: {":deviceId": deviceId},
        ScanIndexForward: false,
        Limit: 1,
    };
}

export function buildWindowQuery(
    tableName: string,
    deviceId: string,
    from: string,
    to: string,
    limit?: number,
    exclusiveStartKey?: QueryKey,
): QueryParameters {
    return {
        TableName: tableName,
        KeyConditionExpression: "#deviceId = :deviceId AND #ts BETWEEN :from AND :to",
        ExpressionAttributeNames: {
            "#deviceId": "deviceId",
            "#ts": "timestamp",
        },
        ExpressionAttributeValues: {
            ":deviceId": deviceId,
            ":from": from,
            ":to": to,
        },
        ScanIndexForward: false,
        ...(limit === undefined ? {} : {Limit: limit}),
        ...(exclusiveStartKey === undefined ? {} : {ExclusiveStartKey: exclusiveStartKey}),
    };
}
