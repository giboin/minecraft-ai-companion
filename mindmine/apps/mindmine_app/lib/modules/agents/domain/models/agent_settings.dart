import 'package:equatable/equatable.dart';

class AgentSettings with EquatableMixin {
  const AgentSettings({required this.values, required this.persona});

  final Map<String, dynamic> values;
  final String persona;

  @override
  List<Object?> get props => [values, persona];
}
