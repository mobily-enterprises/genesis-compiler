import kotlin.math.max

class Greeter {
    fun greet() {
        this.helper()
        helper()
        max(1, 2)
        val f = { x: Int -> x }
        f(1)
        println("hi")
    }

    private fun helper() {}
}

fun main() {
    Greeter().greet()
}
