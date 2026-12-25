FROM python:3.12-slim
WORKDIR /app
COPY api.py cli.py ./
COPY budget ./budget
COPY web ./web
ENV BUDGET_DATA=/var/data PORT=10000 PYTHONUNBUFFERED=1
EXPOSE 10000
CMD ["python3", "api.py"]
