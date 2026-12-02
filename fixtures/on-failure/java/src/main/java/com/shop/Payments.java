package com.shop;

public class Payments {
    private final Repository repo;
    private final ErrorsAdapter errors;

    public Payments(Repository repo, ErrorsAdapter errors) {
        this.repo = repo;
        this.errors = errors;
    }

    public int charge(int amount) {
        try {
            return repo.save(amount);
        } catch (IllegalStateException e) {
            repo.revert(amount);
            throw errors.adapt(e);
        } catch (RuntimeException e) { errors.register(e); throw e; }
        finally {
            repo.close();
        }
    }
}
