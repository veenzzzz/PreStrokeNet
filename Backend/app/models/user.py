from sqlalchemy import Boolean, Column, Integer, String, DateTime, true
from sqlalchemy.sql import func

from app.core.database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    full_name = Column(String(100), nullable=False)
    email = Column(String(150), unique=True, nullable=False, index=True)
    password = Column(String(255), nullable=False)
    role = Column(String(20), nullable=False, default="Doctor", server_default="Doctor")
    phone = Column(String(50), nullable=True)
    medical_license = Column(String(50), nullable=True)
    department = Column(String(100), nullable=True)
    institution = Column(String(150), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default=true())

    created_at = Column(DateTime(timezone=True), server_default=func.now())