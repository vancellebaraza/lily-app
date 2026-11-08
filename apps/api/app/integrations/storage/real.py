"""Cloudflare R2 storage through its S3-compatible API."""

from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.integrations.storage.base import Storage, StoredObject


class R2Storage(Storage):
    def __init__(
        self, account_id: str, access_key_id: str, secret_access_key: str, bucket: str
    ) -> None:
        if not (account_id and access_key_id and secret_access_key and bucket):
            raise RuntimeError(
                "R2 is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, "
                "R2_SECRET_ACCESS_KEY and R2_BUCKET."
            )
        self.bucket = bucket
        self._client: Any = boto3.client(
            "s3",
            endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )

    def presign_put(self, key: str, content_type: str, size: int, expires: int = 300) -> str:
        return str(
            self._client.generate_presigned_url(
                "put_object",
                Params={
                    "Bucket": self.bucket,
                    "Key": key,
                    "ContentType": content_type,
                    "ContentLength": size,
                },
                ExpiresIn=expires,
            )
        )

    def presign_get(self, key: str, expires: int = 300) -> str:
        return str(
            self._client.generate_presigned_url(
                "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=expires
            )
        )

    def head(self, key: str) -> StoredObject | None:
        try:
            r = self._client.head_object(Bucket=self.bucket, Key=key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        return StoredObject(int(r["ContentLength"]), str(r.get("ContentType", "")))

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self._client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    def get(self, key: str, max_bytes: int) -> bytes | None:
        try:
            r = self._client.get_object(Bucket=self.bucket, Key=key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        if int(r.get("ContentLength", 0)) > max_bytes:
            r["Body"].close()
            raise ValueError("object is too large")
        data: bytes = r["Body"].read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError("object is too large")
        return data

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self.bucket, Key=key)
