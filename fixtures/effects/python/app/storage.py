import os

import boto3

s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"])


def upload(key, body):
    s3.put_object(Bucket=os.environ["RECEIPTS_BUCKET"], Key=key, Body=body)
