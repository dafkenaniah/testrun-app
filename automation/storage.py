"""Durable, versioned S3 receipts with optimistic locking."""
import json
import re


class Conflict(RuntimeError):
    pass


class Store:
    def __init__(self, s3, bucket, prefix):
        self.s3, self.bucket, self.prefix = s3, bucket, prefix

    def key(self, name):
        if not re.fullmatch(r"(?:jobs/[a-f0-9]{64}|(?:days|mail)/[0-9]{4}-[0-9]{2}-[0-9]{2})", name):
            raise ValueError("Invalid receipt name.")
        return self.prefix + name + ".json"

    def read(self, name):
        try:
            response = self.s3.get_object(Bucket=self.bucket, Key=self.key(name))
        except Exception as error:
            code = getattr(error, "response", {}).get("Error", {}).get("Code")
            if code in {"NoSuchKey", "404"}:
                return None, None
            if code in {"AccessDenied", "403"}:
                # S3 returns 403 for an absent object when unrestricted bucket
                # listing is not granted. Check only this validated state key.
                # An existing but inaccessible receipt must still fail closed.
                listing = self.s3.list_objects_v2(Bucket=self.bucket, Prefix=self.key(name), MaxKeys=1)
                if not any(item["Key"] == self.key(name) for item in listing.get("Contents", [])):
                    return None, None
            raise
        return json.loads(response["Body"].read()), response["ETag"]

    def write(self, name, value, etag=None):
        condition = {"IfMatch": etag} if etag else {"IfNoneMatch": "*"}
        try:
            return self.s3.put_object(Bucket=self.bucket, Key=self.key(name),
                Body=(json.dumps(value, sort_keys=True) + "\n").encode(),
                ContentType="application/json", ServerSideEncryption="AES256", **condition)["ETag"]
        except Exception as error:
            code = getattr(error, "response", {}).get("Error", {}).get("Code")
            if code in {"PreconditionFailed", "ConditionalRequestConflict", "412", "409"}:
                raise Conflict("Receipt was changed by another operation.") from None
            raise
