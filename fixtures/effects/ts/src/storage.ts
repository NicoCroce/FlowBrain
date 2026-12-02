import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export const s3 = new S3Client({ region: process.env.AWS_REGION });

export async function uploadReceipt(key: string, body: string): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: process.env.RECEIPTS_BUCKET, Key: key, Body: body }));
}
