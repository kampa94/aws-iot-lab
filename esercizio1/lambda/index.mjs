import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// L'evento è il payload MQTT arricchito dalla regola (device_id, ts)
export const handler = async (event) => {
    console.log("Evento ricevuto:", JSON.stringify(event));

    await ddb.send(
        new PutCommand({
            TableName: process.env.TABLE_NAME,
            Item: event,
        })
    );

    await s3.send(
        new PutObjectCommand({
            Bucket: process.env.BUCKET_NAME,
            Key: `${event.device_id}/${event.ts}.json`,
            Body: JSON.stringify(event),
            ContentType: "application/json",
        })
    );

    return { ok: true };
};