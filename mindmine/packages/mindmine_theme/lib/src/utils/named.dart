import 'package:equatable/equatable.dart';

class Named<T> with EquatableMixin {
  const Named(this.name, this.value);

  final String name;
  final T value;

  @override
  List<Object?> get props => [name, value];
}

extension NamedExtension<T> on T {
  Named<T> named(String name) => Named<T>(name, this);
}
