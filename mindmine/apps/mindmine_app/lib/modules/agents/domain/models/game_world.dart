import 'package:equatable/equatable.dart';

class GameWorld with EquatableMixin {
  const GameWorld({
    required this.host,
    required this.port,
    required this.name,
    required this.version,
  });

  final String host;
  final int port;
  final String name;
  final String? version;

  @override
  List<Object?> get props => [host, port, name, version];
}
