import os

import boto3

s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])


def subir(clave, cuerpo):
    s3.put_object(Bucket=os.environ["COMPROBANTES_BUCKET"], Key=clave, Body=cuerpo)
