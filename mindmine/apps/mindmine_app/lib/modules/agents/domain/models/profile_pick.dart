import 'package:equatable/equatable.dart';

sealed class ProfilePick with EquatableMixin {
  const ProfilePick();
}

class PickedProfile extends ProfilePick {
  const PickedProfile({required this.name, required this.json});

  final String? name;
  final Map<String, dynamic> json;

  @override
  List<Object?> get props => [name, json];
}

class InvalidProfile extends ProfilePick {
  const InvalidProfile();

  @override
  List<Object?> get props => const [];
}
