using System;
using Sample.Domain;
using Sample.Infrastructure;
using Sample.Infrastructure.Adapters;

namespace Sample.Application
{
    public class UserService
    {
        private readonly IUserRepository _repo;
        private readonly INotifier _notifier;
        private readonly CommandBus _bus;
        private readonly NotifierFactory _factory;

        public UserService(IUserRepository repo, INotifier notifier, CommandBus bus, NotifierFactory factory)
        {
            _repo = repo;
            _notifier = notifier;
            _bus = bus;
            _factory = factory;
        }

        public User Get(int id)
        {
            return ExecuteUseCase.Run(() => _repo.FindById(id));
        }

        public User Create(string email)
        {
            User user;
            try
            {
                user = _repo.FindByEmail(email);
            }
            catch (InvalidOperationException)
            {
                user = this._repo.Save(new User(email));
            }
            _notifier.Notify(user);
            _bus.Dispatch(new CreateUserCommand(email));
            var notifier = _factory.Create();
            notifier.Notify(user);
            return user;
        }
    }
}
