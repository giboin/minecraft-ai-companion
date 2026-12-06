import 'package:equatable/equatable.dart';

class LocalModel with EquatableMixin {
  const LocalModel({required this.name, required this.path, this.bytes});

  final String name;
  final String path;
  final int? bytes;

  @override
  List<Object?> get props => [name, path, bytes];
}
