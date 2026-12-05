import 'package:equatable/equatable.dart';

class LocalModel with EquatableMixin {
  const LocalModel({required this.name, required this.path});

  final String name;
  final String path;

  @override
  List<Object?> get props => [name, path];
}
