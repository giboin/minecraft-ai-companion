import 'package:equatable/equatable.dart';

enum AgentPresence { offline, joining, inGame }

class Agent with EquatableMixin {
  const Agent({
    required this.name,
    required this.presence,
    required this.isNameUsedInGame,
  });

  final String name;
  final AgentPresence presence;
  final bool isNameUsedInGame;

  bool get isInGame => presence == .inGame;

  @override
  List<Object?> get props => [name, presence, isNameUsedInGame];
}
