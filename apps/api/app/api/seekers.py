from typing import Annotated

from fastapi import Depends, Query, Response

from app import ratelimit
from app.access import DB, seeker_only
from app.principal import Principal
from app.repositories.applications import SeekerApplicationRepository
from app.repositories.seeker_profiles import SeekerProfileRepository
from app.route_check import LilyRouter
from app.schemas.cv import DownloadUrlOut, UploadUrlIn, UploadUrlOut
from app.schemas.jobs import MyApplicationPage
from app.schemas.profile import ProfileIn, ProfileOut
from app.services.contact_scan import ensure_no_contact_details
from app.services.cv import CvService

router = LilyRouter(prefix="/seekers", tags=["seekers"])

Me = Annotated[Principal, Depends(seeker_only)]


@router.get("/me", response_model=ProfileOut)
async def get_profile(me: Me, db: DB) -> ProfileOut:
    return await SeekerProfileRepository(db).get_own(me)


@router.put("/me", response_model=ProfileOut)
async def put_profile(data: ProfileIn, me: Me, db: DB) -> ProfileOut:
    # Employers pay to unlock contact details, so none may be written into the free-text fields.
    ensure_no_contact_details(data.model_dump())
    profile = await SeekerProfileRepository(db).replace_own(me, data)
    await db.commit()
    return profile


@router.post("/me/cv/upload-url", response_model=UploadUrlOut)
async def cv_upload_url(data: UploadUrlIn, me: Me, db: DB) -> UploadUrlOut:
    await ratelimit.hit(f"cv-upload:{me.user_id}", 10, 3600)
    return await CvService(db).upload_url(me, data)


@router.post("/me/cv/confirm", response_model=ProfileOut)
async def cv_confirm(me: Me, db: DB) -> ProfileOut:
    return await CvService(db).confirm(me)


@router.get("/me/cv/download-url", response_model=DownloadUrlOut)
async def cv_download_url(me: Me, db: DB) -> DownloadUrlOut:
    return await CvService(db).download_url(me)


@router.delete("/me/cv", status_code=204)
async def cv_delete(me: Me, db: DB) -> Response:
    await CvService(db).delete(me)
    return Response(status_code=204)


@router.get("/me/applications", response_model=MyApplicationPage)
async def my_applications(
    me: Me,
    db: DB,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> MyApplicationPage:
    return await SeekerApplicationRepository(db).list_own(me, limit, cursor)
