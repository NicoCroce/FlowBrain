import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export const s3 = new S3Client({ region: process.env.AWS_REGION });

export async function subirComprobante(clave: string, cuerpo: string): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: process.env.COMPROBANTES_BUCKET, Key: clave, Body: cuerpo }));
}
