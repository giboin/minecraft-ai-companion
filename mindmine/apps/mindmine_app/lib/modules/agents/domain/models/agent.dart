import 'package:equatable/equatable.dart';

enum AgentPresence { offline, joining, inGame }

class Agent with EquatableMixin {
  const Agent({required this.name, required this.presence});

  final String name;
  final AgentPresence presence;

  bool get isInGame => presence == .inGame;

  @override
  List<Object?> get props => [name, presence];
}
