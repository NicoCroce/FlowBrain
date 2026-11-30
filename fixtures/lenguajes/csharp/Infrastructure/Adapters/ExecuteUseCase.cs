using System;

namespace Sample.Infrastructure.Adapters;

public static class ExecuteUseCase
{
    public static T Run<T>(Func<T> action) => action();
}
