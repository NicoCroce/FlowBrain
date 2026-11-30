package com.example.users.domain

interface Notifier {
    fun notify(user: User)
}

class NotifierFactory {
    fun create(): Any? = null
}
