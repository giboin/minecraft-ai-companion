const _highestPort = 65535;

int? parseWorldPort(String text) {
  final port = int.tryParse(text.trim());

  return port != null && port >= 1 && port <= _highestPort ? port : null;
}
