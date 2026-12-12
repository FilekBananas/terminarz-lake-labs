# Obraz do oceny: docker build -t terminarz . && docker run --rm -v "$PWD/io:/io" terminarz --input /io/data.json --output /io/result.json
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY solver ./solver
# Kod skompilowany przy budowie: system plików w kontenerze jury jest tylko do odczytu.
RUN python -m compileall -q solver
USER 10000
ENTRYPOINT ["python", "-m", "solver"]
