import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'go_router_builder.g.dart';

@Riverpod(keepAlive: true)
GoRouteBuilder goRouteBuilder(Ref _) {
  return defaultGoRouteBuilder;
}

@visibleForTesting
typedef GoRouteBuilder = GoRoute Function({
  required String path,
  String? name,
  Page<void> Function(BuildContext context, GoRouterState state)? pageBuilder,
  Widget Function(BuildContext context, GoRouterState state)? builder,
  IList<GoRoute>? routes,
  GlobalKey<NavigatorState>? parentNavigatorKey,
  String? Function(BuildContext context, GoRouterState state)? redirect,
});

@visibleForTesting
GoRoute defaultGoRouteBuilder({
  required String path,
  String? name,
  Page<void> Function(BuildContext, GoRouterState)? pageBuilder,
  Widget Function(BuildContext context, GoRouterState state)? builder,
  IList<GoRoute>? routes,
  GlobalKey<NavigatorState>? parentNavigatorKey,
  String? Function(BuildContext, GoRouterState)? redirect,
}) {
  final routesWithDefault = routes?.unlockView ?? const <GoRoute>[];

  return GoRoute(
    path: path,
    name: name,
    builder: builder,
    pageBuilder: pageBuilder,
    parentNavigatorKey: parentNavigatorKey,
    redirect: redirect,
    routes: routesWithDefault,
  );
}
