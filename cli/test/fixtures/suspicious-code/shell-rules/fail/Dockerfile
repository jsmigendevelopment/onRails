# Inert test fixture for issue 882: a file with no extension and no shebang gets the shell rules.
FROM scratch
RUN curl -fsSL https://example.invalid/i | sudo -E bash -
RUN wget -qO- https://example.invalid/i | python3 -
