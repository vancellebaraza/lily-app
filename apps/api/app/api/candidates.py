import uuid
from typing import Annotated

from fastapi import Depends

from app.access import DB, employer_approved
from app.principal import Principal
from app.repositories.candidates import CandidateRepository
from app.repositories.contacts import ContactRepository
from app.route_check import LilyRouter
from app.schemas.search import CandidateDetail, ContactOut

router = LilyRouter(prefix="/candidates", tags=["candidates"])

Me = Annotated[Principal, Depends(employer_approved)]


@router.get("/{candidate_id}", response_model=CandidateDetail)
async def get_candidate(candidate_id: uuid.UUID, me: Me, db: DB) -> CandidateDetail:
    return await CandidateRepository(db).get_detail(me, candidate_id)


@router.get("/{candidate_id}/contact", response_model=ContactOut)
async def get_candidate_contact(candidate_id: uuid.UUID, me: Me, db: DB) -> ContactOut:
    # 403 not_unlocked unless an unlock exists; the SQL function also writes the audit row.
    contact = await ContactRepository(db).get_unlocked(me, candidate_id)
    await db.commit()  # keeps the audit row the function wrote
    return ContactOut(email=contact.email, phone=contact.phone)
