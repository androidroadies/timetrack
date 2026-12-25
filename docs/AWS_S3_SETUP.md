# AWS S3 Key Access Setup (`plesk-mariadb`)

The Plesk Node.js backend automatically switches from local disk storage to **Amazon S3** when `AWS_REGION` and `AWS_S3_BUCKET` (or both `AWS_S3_BUCKET_SCREENSHOTS` and `AWS_S3_BUCKET_CHAT`) are set.

AWS credentials live **strictly on the server**—never in `web-admin/`, Electron bundles, GitHub Pages variables, or git.

## 1. Create a Private S3 Bucket

1. Open **AWS Console → S3 → Create bucket**.
2. Choose your region (e.g., `ap-south-1`).
3. Leave **Block *all* public access** **ENABLED** (all downloads/uploads use short-lived presigned URLs).
4. *(Optional)* Configure **CORS** on the bucket so browser/desktop direct chat uploads work:
   ```json
   [
     {
       "AllowedOrigins": ["https://skytrack.vmsaccounts.com"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag", "Content-Range", "Content-Length"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

## 2. Create a Least-Privilege IAM User & Access Key

Attach this **minimal** inline policy (replace `YOUR_BUCKET_NAME`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "SkyTrackBucketCheck",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME"
    },
    {
      "Sid": "SkyTrackObjects",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject"
      ],
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME/*"
    }
  ]
}
```

Then create an **Access key** (Application running outside AWS) and save `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` securely. *(Never paste keys into chat or commit them to git.)*

## 3. Add Env Vars in Plesk

Open **Plesk → Node.js → `Environment`** (or `/skytrack.vmsaccounts.com/server/.env`) and add:

```env
AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=YOUR_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY=YOUR_SECRET_ACCESS_KEY
AWS_S3_BUCKET=YOUR_BUCKET_NAME
```

*(Or use `AWS_S3_BUCKET_SCREENSHOTS` + `AWS_S3_BUCKET_CHAT` instead of `AWS_S3_BUCKET` if you created two separate buckets.)*

## 4. Install Packages, Verify & Restart

1. In **Plesk → Node.js → Run Node.js commands**, run:
   - `install` (installs `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`)
   - `run check:aws` *(checks `HeadBucket` without printing secrets!)*
   - *(Optional full test)* `run check:aws -- --probe` *(uploads, presigns, downloads, and deletes a tiny `_healthcheck/*.txt` file)*
2. Click **Restart App**.
3. Open **`https://skytrack.vmsaccounts.com/health`** — confirm it returns:
   ```json
   {"ok":true,"db":"mariadb","storage":"s3"}
   ```
