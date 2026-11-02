"""Local smoke check: real PostgreSQL, Redis, S3 and mail without secret output."""
import os
import smtplib
import uuid
import urllib.request
import boto3
import redis
from botocore.config import Config
from sqlalchemy import create_engine, text

engine = create_engine(os.environ['PLATFORM_TEST_DATABASE_URL'], hide_parameters=True)
with engine.begin() as connection:
    assert connection.scalar(text('SELECT current_database()')) == 'my_tutor_os_test'
    connection.execute(text('CREATE TEMP TABLE runtime_probe (value integer)'))
    connection.execute(text('INSERT INTO runtime_probe VALUES (42)'))
    assert connection.scalar(text('SELECT value FROM runtime_probe')) == 42
print('PostgreSQL test database: real transaction passed')
assert redis.Redis.from_url(os.environ['PLATFORM_REDIS_URL']).ping()
print('Redis: authenticated PING passed')
client = boto3.client('s3', endpoint_url=os.environ['PLATFORM_S3_ENDPOINT_URL'],
    aws_access_key_id=os.environ['PLATFORM_S3_ACCESS_KEY'],
    aws_secret_access_key=os.environ['PLATFORM_S3_SECRET_KEY'],
    region_name=os.environ['PLATFORM_S3_REGION'], config=Config(signature_version='s3v4'))
bucket = os.environ['PLATFORM_S3_BUCKET']
if not any(item['Name'] == bucket for item in client.list_buckets()['Buckets']):
    client.create_bucket(Bucket=bucket)
key = f'runtime-probes/{uuid.uuid4()}'
try:
    client.put_object(Bucket=bucket, Key=key, Body=b'local-runtime-smoke')
    assert client.get_object(Bucket=bucket, Key=key)['Body'].read() == b'local-runtime-smoke'
finally:
    client.delete_object(Bucket=bucket, Key=key)
print('MinIO: authenticated S3 put/get/delete passed')
with smtplib.SMTP(os.environ['PLATFORM_SMTP_HOST'], int(os.environ['PLATFORM_SMTP_PORT']), timeout=10) as mail:
    assert mail.noop()[0] == 250
assert urllib.request.urlopen('http://127.0.0.1:58025/api/v1/info', timeout=10).status == 200
print('Mailpit: SMTP and HTTP API passed (no external mail sent)')
