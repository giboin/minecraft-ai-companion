import 'package:equatable/equatable.dart';

class AppRoute with EquatableMixin {
  const AppRoute(this.path, this.location, this.name);

  final String path;
  final String location;
  final String name;

  @override
  List<Object?> get props => [path, location, name];
}

abstract final class Routes {
  static const initial = '/';
  static const home = AppRoute('/home', '/home', 'home');

  static final cheatCodes = AppRoute(
    '/cheat-codes',
    '${home.location}/cheat-codes',
    'cheat-codes',
  );
  static final helloWorld = AppRoute(
    '/hello-world',
    '${cheatCodes.location}/hello-world',
    'hello-world',
  );
}

extension StringX on String {
  String buildQueryParams(Map<String, dynamic> queryParams) {
    final queryParamsNotNullable = <String, dynamic>{
      for (final MapEntry(:key, :value) in queryParams.entries) key: ?value,
    };

    return Uri(
      path: this,
      queryParameters: queryParamsNotNullable.isEmpty
          ? null
          : queryParamsNotNullable,
    ).toString();
  }
}
